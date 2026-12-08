import { useState } from 'react';
import { FiMoreVertical } from 'react-icons/fi';
import { MdOutlineContentCopy, MdOutlineDelete } from 'react-icons/md';
import { Password } from '../utils/types';
import clippy from 'copy-to-clipboard';
import { PBKDF2 } from '../utils/pbkdf2';
import { readJson } from '../utils/json';

// Migration note: copy() previously fetched the PIN verifier from Supabase
// (`Users` table) and compared PBKDF2(pin) locally. Now the salt comes from
// /api/fetch/{userid} (prop `salt`, or fetched here) and the verifier is
// checked server-side by POST /api/vault/unlock, which also establishes the
// session /api/decrypt now requires. Raw PIN never leaves the browser.

const Drop: React.FC<{ userid: string; pass: Password; update: any; salt?: string | null }> = ({
  userid,
  pass,
  update,
  salt,
}) => {
  const [visible, setVisible] = useState(false);

  async function copy() {
    const pin = prompt('PIN Code');
    if (!pin || !/^\d{4}$/.test(pin)) {
      return alert('Please follow 4 number pin. Which should be numerical pin!');
    }

    let vaultSalt = salt;
    if (!vaultSalt) {
      const state = await fetch(`/api/fetch/${userid}`)
        .then((r) => readJson<{ salt?: string | null }>(r, {}))
        .catch(() => null);
      vaultSalt = state?.salt;
    }
    if (!vaultSalt) return alert('Vault not loaded. Please refresh.');

    const pinHash = await PBKDF2(pin, vaultSalt);
    const unlockRes = await fetch('/api/vault/unlock', {
      method: 'POST',
      body: JSON.stringify({ vaultId: userid, pinHash }),
    }).catch(() => null);
    if (!unlockRes?.ok) return alert('Wrong PIN!');

    fetch('/api/decrypt', {
      method: 'POST',
      body: JSON.stringify({ input: pass.password }),
    })
      .then((data) => readJson<{ decrypted?: string }>(data, {}))
      .then((res) => {
        if (typeof res.decrypted !== 'string') {
          alert('Could not decrypt. Vault locked or ciphertext not owned.');
          return;
        }
        clippy(res.decrypted);
        alert('Copied the secret');
        setVisible(false);
      })
      .catch(() => alert('Could not decrypt. Please try again.'));
  }

  function del() {
    const confirmation = confirm(
      'Are you sure you want to delete ? This cannot be reversed.',
    );
    if (confirmation == true) {
      fetch(`/api/delete/${userid}/${pass.uid}`, { method: 'DELETE' })
        .then((a) => readJson<{ status?: string }>(a, {}))
        .then((res) => {
          if (res?.status === 'success') setVisible(false);
          else alert('Could not delete. Unlock your vault first.');
        })
        .catch(() => alert('Could not delete. Unlock your vault first.'));
    } else return;
  }

  return (
    <>
      {visible && (
        <div className="copypaste">
          <div id="copy">
            <MdOutlineContentCopy onClick={() => copy()} />
          </div>
          <div id="delete">
            <MdOutlineDelete
              style={{ color: 'var(--bg)' }}
              onClick={() => {
                del();
                update();
              }}
            />
          </div>
        </div>
      )}
      <button className="more" onClick={() => setVisible((a) => !a)}>
        <FiMoreVertical />
      </button>
    </>
  );
};
export default Drop;
