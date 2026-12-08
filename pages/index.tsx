import { useEffect, useState } from 'react';

import styles from '../styles/Pass.module.css';

import Drop from '../components/Drop';
import NewPass from '../components/NewPass';

import { PBKDF2 } from '../utils/pbkdf2';
import { readJson } from '../utils/json';

// Migration note: this page previously used Supabase Auth (Google OAuth) for
// identity and the Supabase `Users` table for the PIN verifier, with
// getServerSideProps fetching https://passket.vercel.app/api/fetch/{id}.
// Identity is now a per-vault Durable Object (see MIGRATION_NOTES.md):
// the browser stores its vaultId in localStorage, derives the PIN verifier
// locally with PBKDF2(pin, salt) (raw PIN never leaves the browser), and
// unlocks via /api/vault/unlock. UI/flow (prompt PIN, blurred reveal for
// 15s, add-pass dialog) is preserved from the original.

export const color = ['white', 'blue', 'green', 'yellow', 'violet', 'red'];

const VAULT_KEY = 'passket_vault_id';

function validPin(pin: string | null): pin is string {
  return !!pin && /^\d{4}$/.test(pin);
}

export default function Home() {
  const [vaultId, setVaultId] = useState<string | null>(null);
  const [salt, setSalt] = useState<string | null>(null);
  const [hasPin, setHasPin] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const [addToggle, setAddToggle] = useState(false);
  const [accToggle, setAcc] = useState(false);

  const [passes, setPasses] = useState<any[]>([]);

  async function fetchState(id: string) {
    const res = await fetch(`/api/fetch/${id}`)
      .then((a) => readJson<{ keys?: any[]; hasPin?: boolean; salt?: string | null }>(a, {}))
      .catch(() => null);
    if (res) {
      setPasses(res.keys || []);
      setHasPin(!!res.hasPin);
      setSalt(res.salt || null);
    }
    return res;
  }

  useEffect(() => {
    const id = window.localStorage.getItem(VAULT_KEY);
    if (!id) {
      setLoaded(true);
      return;
    }
    setVaultId(id);
    fetchState(id).then(() => setLoaded(true));
    fetch('/api/vault/session')
      .then((r) => readJson<{ unlocked?: boolean }>(r, {}))
      .then((r) => setUnlocked(!!r.unlocked))
      .catch(() => {});
  }, []);

  async function unlockWithHash(id: string, pinHash: string): Promise<boolean> {
    const res = await fetch('/api/vault/unlock', {
      method: 'POST',
      body: JSON.stringify({ vaultId: id, pinHash }),
    }).catch(() => null);
    if (res?.ok) {
      setUnlocked(true);
      return true;
    }
    return false;
  }

  async function visible(element, pass) {
    if (element.style.filter == 'none') return;
    const pin = prompt('PIN Code');
    if (!validPin(pin)) {
      return alert('Please follow 4 number pin. Which should be numerical pin!');
    }
    if (!vaultId || !salt) return alert('Vault not loaded. Please refresh.');

    const pinHash = await PBKDF2(pin, salt);
    if (!(await unlockWithHash(vaultId, pinHash))) {
      return alert('Wrong Pin!');
    }

    fetch('/api/decrypt', {
      method: 'POST',
      body: JSON.stringify({ input: pass }),
    })
      .then((data) => readJson<{ decrypted?: string }>(data, {}))
      .then((res) => {
        // Never fall back to displaying the ciphertext as if it were the
        // secret when decryption fails.
        if (typeof res.decrypted !== 'string') {
          alert('Could not decrypt. Vault locked or ciphertext not owned.');
          return;
        }
        element.innerText = res.decrypted;
        element.style.filter = 'none';
      })
      .catch(() => alert('Could not decrypt. Please try again.'));

    setTimeout(() => {
      element.innerText = pass;
      element.style.filter = 'blur(3px)';
    }, 15 * 1000);
  }

  function afterSub(str: string) {
    if (str && str == 'hide') setAddToggle(false);
    setTimeout(() => {
      if (vaultId) fetchState(vaultId);
      setAddToggle(false);
    }, 100);
  }

  async function setNewPass() {
    const pin = prompt('Set new PIN');
    if (!validPin(pin)) {
      return alert(
        'Please follow a 4 number pin. Which should be numerical pin!',
      );
    }

    let id = vaultId;
    let vaultSalt = salt;
    if (!id) {
      const created = await fetch('/api/vault/create', { method: 'POST' })
        .then((r) => readJson<{ vaultId?: string; salt?: string }>(r, {}))
        .catch(() => null);
      if (!created?.vaultId) return alert('Could not create a vault. Try again.');
      id = created.vaultId;
      vaultSalt = created.salt;
      window.localStorage.setItem(VAULT_KEY, id);
      setVaultId(id);
      setSalt(vaultSalt);
    }
    if (!vaultSalt) return alert('Vault salt missing. Please refresh.');

    const pinHash = await PBKDF2(pin, vaultSalt);
    const setRes = await fetch('/api/vault/set-pin', {
      method: 'POST',
      body: JSON.stringify({ vaultId: id, pinHash }),
    }).catch(() => null);
    if (!setRes?.ok) return alert('Could not set your PIN. Try again.');

    await unlockWithHash(id, pinHash);
    alert('This is your new PIN.');
    await fetchState(id);
  }

  async function changePin() {
    const old = prompt('Old PIN');
    if (!validPin(old)) {
      return alert('Please follow 4 number pin. Which should be numerical pin!');
    }
    if (!vaultId || !salt) return alert('Vault not loaded. Please refresh.');

    const newpin = prompt('New PIN');
    if (!validPin(newpin)) {
      return alert('Please follow 4 number pin. Which should be numerical pin!');
    }

    const oldPinHash = await PBKDF2(old, salt);
    const pinHash = await PBKDF2(newpin, salt);
    const res = await fetch('/api/vault/set-pin', {
      method: 'POST',
      body: JSON.stringify({ oldPinHash, pinHash }),
    }).catch(() => null);
    if (res?.ok) alert('Changed your PIN.');
    else alert('Wrong Old PIN !');
  }

  async function lock() {
    await fetch('/api/vault/lock', { method: 'POST' }).catch(() => {});
    setUnlocked(false);
    setAcc(false);
  }

  function forgetVault() {
    if (
      !confirm(
        'Forget this vault on this device? You will need the vault ID to access it again.',
      )
    )
      return;
    window.localStorage.removeItem(VAULT_KEY);
    lock().then(() => window.location.reload());
  }

  if (!loaded)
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

  if (!vaultId || !hasPin)
    return (
      <main
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '95vh',
          flexDirection: 'column',
          gap: 12,
        }}>
        <h2>Seems like you are new here. Lets create a pin for you</h2>
        <button
          id="new"
          style={{
            background: 'var(--bg)',
            margin: '0 !important',
            marginTop: 0,
            marginBottom: 0,
          }}
          onClick={() => setNewPass()}>
          Set PIN
        </button>
      </main>
    );

  return (
    <main>
      <div className="header">
        <div className="left">
          <h1 id="title">Passket</h1>{' '}
          <button
            id="new"
            className="header-add"
            onClick={() => setAddToggle(true)}>
            Add Pass
          </button>
        </div>
        <div>
          <img
            title="Account Options"
            onClick={() => {
              setAcc((a) => !a);
            }}
            src="/favicon.svg"
            alt="user"
            className={styles.profile}
          />
          {accToggle && (
            <div className={styles.options}>
              <p title="Change pin" onClick={() => changePin()}>
                Change Pin
              </p>
              <p title="Lock vault" onClick={() => lock()}>
                {unlocked ? 'Lock' : 'Locked'}
              </p>
              <p title="Forget vault on this device" onClick={() => forgetVault()}>
                Forget vault
              </p>
            </div>
          )}
        </div>
      </div>

      <div className={styles.grid}>
        {passes && passes[0] != null && passes[0]?.uid ? (
          passes.map((pass) => {
            return (
              <div
                key={pass.uid}
                id={color[pass.color]}
                className={styles.passbox}>
                <h2 style={{ userSelect: 'none' }}>{pass.provider}</h2>{' '}
                <Drop update={afterSub} userid={vaultId} pass={pass} salt={salt} />
                <h3>{pass.account}</h3>
                <p
                  onClick={(e) => visible(e.target, pass.password)}
                  className={styles.blur}>
                  {pass.password.split('').reverse().join('')}
                </p>
              </div>
            );
          })
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: '90vh',
              flexDirection: 'column',
              gap: 12,
            }}>
            <h2>
              You currently dont have any passwords saved. Lets make one!
            </h2>
            <button
              id="new"
              onClick={() => setAddToggle(true)}
              style={{
                margin: '0 !important',
                marginTop: 0,
                marginBottom: 0,
              }}>
              Add Pass
            </button>
          </div>
        )}
      </div>

      {addToggle && <NewPass vis={afterSub} userid={vaultId} />}
    </main>
  );
}
