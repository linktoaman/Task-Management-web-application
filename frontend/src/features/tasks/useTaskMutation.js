import { useEffect, useRef, useState } from 'react';

export default function useTaskMutation(onSessionLost) {
  const request = useRef(null);
  const [pending, setPending] = useState(false);

  useEffect(() => () => request.current?.abort(), []);

  async function run(write) {
    if (request.current) {
      return null;
    }

    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    try {
      const result = await write(controller.signal);
      if (controller.signal.aborted) {
        return null;
      }
      if (result.kind === 'signed-out') {
        onSessionLost();
        return null;
      }
      return result;
    } catch {
      return controller.signal.aborted ? null : { kind: 'uncertain' };
    } finally {
      request.current = null;
      if (!controller.signal.aborted) {
        setPending(false);
      }
    }
  }

  return { pending, run };
}
