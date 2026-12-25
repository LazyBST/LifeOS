import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../..');
if (process.env.LIFEOS_TEST_COPY !== '1' || process.env.VERCEL) throw new Error('This is the local test copy. Read tests/browser/README.md.');
if (process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('The test copy must not be given the real keys.');

/** @type {import('next').NextConfig} */
export default {
  distDir: process.env.LIFEOS_TEST_DIST ?? '.next',
  serverExternalPackages: ['unpdf', '@electric-sql/pglite'],
  experimental: { externalDir: true },
  outputFileTracingRoot: root,
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: true }, // the root project checks types, this folder included
  webpack: (config, { webpack }) => {
    // done on the request itself: path aliases from tsconfig are looked up before webpack's own
    const swap = (name, file) => new webpack.NormalModuleReplacementPlugin(new RegExp(`^@/lib/${name}$`), path.join(here, 'stand-ins', file));
    config.plugins.push(swap('supabase/admin', 'admin.ts'), swap('auth', 'auth.ts'));
    return config;
  },
};
