// NextJS Stuff
import type { AppProps } from 'next/app';

// Fonts
import { Space_Grotesk } from 'next/font/google';
const sg = Space_Grotesk({
  weight: ['500', '700'],
  display: 'swap',
  style: ['normal'],
  subsets: ['latin'],
  variable: '--root-font',
});

import '../styles/mobile.css';
import '../styles/globals.css'

import MetaTags from '../components/MetaTags';

// Migration note: Supabase SessionContextProvider (@supabase/auth-helpers-*)
// and @vercel/analytics were removed — auth is now the per-vault PIN unlock
// session (pages/api/vault/*) and there is no Vercel runtime on Workers.
// See MIGRATION_NOTES.md. The packages remain in package.json for now
// (unused; removal is a follow-up cleanup, not a migration requirement).

function MyApp({ Component, pageProps }: AppProps) {
  return (
    <>
      <MetaTags />
      <style jsx global>
        {`
          html {
            --root-font: ${sg.style.fontFamily};
          }
        `}
      </style>

      <Component className={sg.variable} {...pageProps} />
    </>
  );
}

export default MyApp;
