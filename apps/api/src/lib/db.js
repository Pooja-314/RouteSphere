import pg from 'pg';
import { config } from '../config.js';

pg.types.setTypeParser(1700, Number); // numeric -> number (values are small money/weights)
pg.types.setTypeParser(20, Number); // bigint ids/counts fit in a JS number here

export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 });

export const query = (text, params) => pool.query(text, params);
export const one = async (text, params) => (await pool.query(text, params)).rows[0] ?? null;
export const many = async (text, params) => (await pool.query(text, params)).rows;

/** Run fn inside a transaction; fn receives a client with the same query helpers. */
export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const helpers = {
      query: (t, p) => client.query(t, p),
      one: async (t, p) => (await client.query(t, p)).rows[0] ?? null,
      many: async (t, p) => (await client.query(t, p)).rows,
    };
    const result = await fn(helpers);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
