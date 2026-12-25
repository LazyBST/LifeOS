// Test copy only (see ../README.md): a pretend signed-in owner. Never part of the deployed app.
import 'server-only';

if (process.env.LIFEOS_TEST_COPY !== '1') throw new Error('Test copy only.');
export type Session = { userId: string; email: string };
const me: Session = { userId: '00000000-0000-4000-8000-000000000000', email: 'owner@example.test' };
export const currentUser = async (): Promise<Session | null> => me;
export const requireUser = async (): Promise<Session> => me;
export const checkUser = async () => ({ ok: true as const, session: me });
