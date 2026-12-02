import { useEffect, useState } from 'react';

import { loadSession, signOut } from '../tasks/taskApi.js';

const RECHECK_MS = 30_000;
const CHECK_TIMEOUT_MS = 10_000;

function checking() {
  return { kind: 'checking', check: {} };
}

export default function useSession() {
  const [session, setSession] = useState(checking);
  const { accountId, check } = session;

  useEffect(() => {
    if (!check) {
      return undefined;
    }
    let controller;
    let nextCheck;
    let deadline;

    function finish(accountId) {
      window.clearTimeout(deadline);
      setSession((current) => {
        if (current.check !== check) {
          return current;
        }
        if (!accountId) {
          return { kind: accountId === null ? 'signed-out' : 'check-error' };
        }
        return { kind: 'signed-in', accountId, check };
      });
    }

    function verify() {
      if (document.hidden) {
        return;
      }
      controller = new AbortController();
      const { signal } = controller;
      deadline = window.setTimeout(() => {
        controller.abort();
        finish(undefined);
      }, CHECK_TIMEOUT_MS);
      loadSession(signal).then((accountId) => {
        if (!signal.aborted) {
          finish(accountId);
          if (accountId) {
            nextCheck = window.setTimeout(verify, RECHECK_MS);
          }
        }
      }, () => {
        if (!signal.aborted) {
          finish(undefined);
        }
      });
    }

    verify();
    return () => {
      controller?.abort();
      window.clearTimeout(deadline);
      window.clearTimeout(nextCheck);
    };
  }, [check]);

  useEffect(() => {
    function recheck() {
      setSession((current) => {
        if (current.kind === 'signing-out' || current.kind === 'sign-out-error') {
          return current;
        }
        return document.hidden ? { kind: 'suspended' } : checking();
      });
    }

    function suspend() {
      setSession((current) => {
        if (current.kind === 'signing-out' || current.kind === 'sign-out-error') {
          return current;
        }
        return { kind: 'suspended' };
      });
    }

    function onPageShow(event) {
      if (event.persisted) {
        recheck();
      }
    }

    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  function loseSession() {
    setSession((current) => (current.check === check && current.accountId === accountId
      ? { kind: 'signed-out' }
      : current));
  }

  async function handleSignOut() {
    setSession({ kind: 'signing-out' });
    try {
      await signOut();
      setSession({ kind: 'signed-out' });
    } catch {
      setSession({ kind: 'sign-out-error' });
    }
  }

  return { session, loseSession, handleSignOut, retrySession: () => setSession(checking()) };
}
