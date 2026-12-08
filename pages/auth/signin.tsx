import styles from '../../styles/Signin.module.css';

// Migration note: this page was Supabase Google OAuth ("Authorize with
// Google" -> /auth/callback). Auth is now per-vault PIN unlock backed by a
// Durable Object (see MIGRATION_NOTES.md): create a vault (server-generated
// vaultId + salt, PIN verifier derived in-browser) or unlock an existing
// one. The vaultId is stored in localStorage; on a new device, paste the
// vault ID from the old device to unlock the same vault.

import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { PBKDF2 } from '../../utils/pbkdf2';
import { readJson } from '../../utils/json';

const VAULT_KEY = 'passket_vault_id';

function validPin(pin: string | null): pin is string {
  return !!pin && /^\d{4}$/.test(pin);
}

export default function SignIn() {
  const router = useRouter();
  const [hasLocalVault, setHasLocalVault] = useState(false);
  const [vaultInput, setVaultInput] = useState('');

  useEffect(() => {
    setHasLocalVault(!!window.localStorage.getItem(VAULT_KEY));
  }, []);

  async function unlock(vaultId: string, pinHash: string): Promise<boolean> {
    const res = await fetch('/api/vault/unlock', {
      method: 'POST',
      body: JSON.stringify({ vaultId, pinHash }),
    }).catch(() => null);
    return !!res?.ok;
  }

  async function unlockWithPromptPIN(vaultId: string) {
    const pin = prompt('PIN Code');
    if (!validPin(pin)) {
      return alert('Please follow 4 number pin. Which should be numerical pin!');
    }
    const state = await fetch(`/api/fetch/${vaultId}`)
      .then((r) => readJson<{ salt?: string | null }>(r, {}))
      .catch(() => null);
    if (!state?.salt) return alert('Vault not found. Check the vault ID.');
    const pinHash = await PBKDF2(pin, state.salt);
    if (await unlock(vaultId, pinHash)) {
      window.localStorage.setItem(VAULT_KEY, vaultId);
      router.push('/');
    } else alert('Wrong Pin!');
  }

  async function createVault() {
    const pin = prompt('Set new PIN');
    if (!validPin(pin)) {
      return alert('Please follow a 4 number pin. Which should be numerical pin!');
    }
    const created = await fetch('/api/vault/create', { method: 'POST' })
      .then((r) => readJson<{ vaultId?: string; salt?: string }>(r, {}))
      .catch(() => null);
    if (!created?.vaultId) return alert('Could not create a vault. Try again.');

    const pinHash = await PBKDF2(pin, created.salt);
    const setRes = await fetch('/api/vault/set-pin', {
      method: 'POST',
      body: JSON.stringify({ vaultId: created.vaultId, pinHash }),
    }).catch(() => null);
    if (!setRes?.ok) return alert('Could not set your PIN. Try again.');

    window.localStorage.setItem(VAULT_KEY, created.vaultId);
    await unlock(created.vaultId, pinHash);
    router.push('/');
  }

  return (
    <main className={styles.main}>
      <div key="vault" className={styles.container}>
        <div className={styles.login}>
          <div className={styles.lefty}>
            <div className={styles.titles}>
              <div className={styles.name}>
                <h1>Passket</h1>
              </div>
              <p>
                A Secure yet Transparent way to store your password locked
                behind a 4-digit pin
              </p>
            </div>
          </div>

          <div className={styles.inputs}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {hasLocalVault ? (
                <button
                  className={styles.signin}
                  onClick={() => {
                    const id = window.localStorage.getItem(VAULT_KEY);
                    if (id) unlockWithPromptPIN(id);
                  }}>
                  Unlock vault
                </button>
              ) : (
                <button className={styles.signin} onClick={() => createVault()}>
                  Create vault
                </button>
              )}
              <input
                autoComplete="off"
                value={vaultInput}
                onChange={(e) => setVaultInput(e.target.value.trim())}
                placeholder="Existing vault ID (other device)"
                style={{ marginTop: 10 }}
              />
              <button
                className={styles.signin}
                onClick={() => {
                  if (vaultInput) unlockWithPromptPIN(vaultInput);
                }}>
                Unlock with vault ID
              </button>
            </div>
          </div>
          <p className={styles.credits}>
            Made by <a href="https://marban.is-a.dev">Marban</a> and{' '}
            <a href="https://www.linkedin.com/in/harshan-am">Harshan</a>
          </p>
        </div>
      </div>
    </main>
  );
}
