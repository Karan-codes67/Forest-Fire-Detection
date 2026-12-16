"""Use private PostgreSQL storage when DATABASE_URL is configured."""
import re
from contextlib import contextmanager


class PostgresDatabase:
    def __init__(self, connection):
        self.connection = connection

    def execute(self, sql, params=()):
        return self.connection.execute(sql.replace("?", "%s"), params)

    def executemany(self, sql, rows):
        with self.connection.cursor() as cursor:
            cursor.executemany(sql.replace("?", "%s"), rows)

    def executescript(self, sql):
        # The shared schema scripts only contain simple DDL statements.
        sql = sql.replace("check(json_valid(info))", "check(info::jsonb is not null)")
        sql = re.sub(r"\bblob\b", "bytea", sql)
        sql = re.sub(r"\breal\b", "double precision", sql)
        for statement in sql.split(";"):
            if statement.strip():
                self.connection.execute(statement)


@contextmanager
def open_postgres(database_url, write=False, initialize=False):
    import psycopg
    from psycopg.rows import dict_row

    with psycopg.connect(database_url, row_factory=dict_row, connect_timeout=10,
                         sslmode="require", prepare_threshold=None) as connection:
        if not write and not initialize:
            connection.execute("set transaction isolation level repeatable read")
        else:
            # Serialize writers so duplicate detection and updates remain atomic.
            connection.execute("select pg_advisory_xact_lock(63168158)")
        if initialize:
            connection.execute("create schema if not exists vanraksha_private")
            connection.execute("revoke all on schema vanraksha_private from public")
        connection.execute("set local search_path to vanraksha_private")
        yield PostgresDatabase(connection)
