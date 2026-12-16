"""Phone verification for public reporting. Officer accounts remain separate."""
import hashlib
import os
import re
import secrets
import time

import requests
from flask import abort, jsonify, request
from itsdangerous import URLSafeTimedSerializer, BadSignature


def register(app, settings, private, connection):
    key = private / "reporter-session.key"
    if not key.exists():
        key.write_bytes(secrets.token_bytes(32))
    account, token, service = [settings.get(k) for k in
        ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_VERIFY_SERVICE_SID")]
    live = all((account, token, service))
    on_render = os.getenv("RENDER") == "true"
    hosted_demo = on_render and os.getenv("VANRAKSHA_HOSTED_DEMO_OTP") == "1"
    local_demo = not on_render and os.getenv("VANRAKSHA_DEMO_OTP") == "1"
    demo = not live and (hosted_demo or local_demo)
    # Demo sessions should not carry over to SMS mode.
    mode = "sms" if live else "demo" if demo else "unavailable"
    signer = URLSafeTimedSerializer(key.read_bytes(), salt="civilian-"+mode)
    challenges = {}

    def identity():
        try:
            return signer.loads(request.cookies.get("reporter", ""), max_age=86400)
        except BadSignature:
            return None

    @app.get("/api/phone")
    def session():
        return jsonify(phone=identity(), mode=mode)

    @app.post("/api/phone")
    def verify():
        data = request.get_json()
        if data.get("logout"):
            response = jsonify(ok=True)
            response.delete_cookie("reporter", path="/api")
            return response
        phone = data.get("phone", "")
        code = data.get("code")
        if not isinstance(phone,str) or not re.fullmatch(r"[6-9][0-9]{9}",phone):
            abort(400, "Enter a valid Indian mobile number.")
        if code is not None and (not isinstance(code,str) or not re.fullmatch(r"[0-9]{4,10}",code)):
            abort(400, "Check your OTP.")
        if not live and not (demo and (hosted_demo or request.remote_addr == "127.0.0.1")):
            abort(503, "SMS service is not configured.")
        now = time.time()
        if live:
            action = "send" if code is None else "check"
            with connection(True) as db:
                db.execute("delete from limits where stamp<?", (now - 600,))
                for who, limit in [(phone, 3 if code is None else 6), (request.remote_addr, 20)]:
                    client = "otp:" + action + ":" + who
                    attempts = db.execute(
                        "select count(*) as total from limits where client=?", (client,)
                    ).fetchone()["total"]
                    if attempts >= limit:
                        abort(429, "Too many attempts. Try again in ten minutes.")
                    db.execute("insert into limits values(?,?)", (client, now))

            path = "Verifications" if code is None else "VerificationCheck"
            fields = {"Channel":"sms"} if code is None else {"Code":code}
            try:
                response = requests.post(f"https://verify.twilio.com/v2/Services/{service}/{path}",
                    data={"To":"+91"+phone,**fields},auth=(account,token),timeout=12)
                if code is not None and response.status_code in (400,404):
                    abort(400,"Invalid or expired OTP.")
                response.raise_for_status()
                result = response.json()
            except (requests.RequestException, ValueError):
                abort(503,"SMS service unavailable. Try again.")
            if code is None:
                if result.get("status")!="pending":
                    abort(503,"Unable to send OTP.")
                return jsonify(mode=mode)
            if result.get("status")!="approved" or result.get("to")!="+91"+phone:
                abort(400,"Invalid or expired OTP.")
        elif code is None:
            otp = f"{secrets.randbelow(1000000):06d}"
            challenges[phone]=(hashlib.sha256(otp.encode()).digest(),now+300)
            if local_demo:
                print(f"LOCAL DEMO ONLY | phone ending {phone[-4:]} | OTP {otp}", flush=True)
            return jsonify(mode=mode, demo_code=otp)
        else:
            digest,expiry=challenges.get(phone,(b"",0))
            if expiry<now or not secrets.compare_digest(digest,hashlib.sha256(code.encode()).digest()):
                abort(400,"Invalid or expired OTP.")
            if challenges.pop(phone,None)!=(digest,expiry):
                abort(400,"OTP already used.")
        response=jsonify(phone=phone,mode=mode)
        response.set_cookie("reporter",signer.dumps(phone),max_age=86400,httponly=True,
                            secure=request.is_secure,samesite="Strict",path="/api")
        return response
    return identity
