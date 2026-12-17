import os

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

_pool: ConnectionPool | None = None


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        # Bounded pool = bounded DB concurrency (free-tier Postgres allows few connections).
        _pool = ConnectionPool(os.environ["DATABASE_URL"], min_size=1, max_size=int(os.getenv("DB_POOL_MAX", "5")),
                               kwargs={"row_factory": dict_row, "autocommit": False}, open=True)
    return _pool


def close() -> None:
    global _pool
    if _pool:
        _pool.close()
        _pool = None
