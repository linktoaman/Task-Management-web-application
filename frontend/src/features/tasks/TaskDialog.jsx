import { useId, useLayoutEffect, useRef } from 'react';

export default function TaskDialog({ title, description, children, initialFocus, pending, onCancel }) {
  const headingId = useId();
  const descriptionId = useId();
  const dialogRef = useRef(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    initialFocus.current.focus();
    return () => dialog.close();
  }, [initialFocus]);

  function cancel(event) {
    event.preventDefault();
    if (!pending) {
      onCancel();
    }
  }

  return (
    <dialog ref={dialogRef} className="task-dialog" aria-modal="true" aria-labelledby={headingId}
      aria-describedby={description ? descriptionId : undefined} onCancel={cancel}>
      <h2 id={headingId}>{title}</h2>
      {description && <p id={descriptionId}>{description}</p>}
      {children}
    </dialog>
  );
}
