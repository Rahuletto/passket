import { useRouter } from 'next/router';
import { useEffect } from 'react';

// Migration note: this page completed the Supabase Google OAuth callback
// (exchangeCodeForSession). There is no external IdP anymore — vault
// unlock is handled by /api/vault/unlock — so the callback simply returns
// to the vault home. Route kept so old bookmarks/links still resolve.

export default function Callback() {
  const router = useRouter();

  useEffect(() => {
    router.push('/');
  }, []);

  return (
    <main
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '90vh',
        flexDirection: 'column',
        gap: 12,
      }}>
      <h2>Loading</h2>
    </main>
  );
}
