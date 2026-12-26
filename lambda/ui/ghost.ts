/**
 * What you are carrying, while you carry it.
 *
 * The browser's own answer is a translucent photograph of whatever element the drag started on,
 * which for a 24-pixel key in the bar is a smear, and for a row in the launcher is a wide strip
 * of list that looks nothing like the card you are about to get. Both read as a glitch rather
 * than as a thing in hand.
 *
 * So the surface draws its own: a small plate with the name on it, in the surface's own colours,
 * the same for every drag. It is deliberately not a preview of the card -- a preview would
 * promise a size the drop does not always honour, and the drop preview already says where.
 *
 * Built into the document because `setDragImage` photographs a *rendered* element, so it has to
 * be on screen at the moment of the call, and removed on the next frame because by then the
 * photograph has been taken.
 */
export function carry(event: React.DragEvent, label: string): void {
  try {
    const plate = document.createElement('div');
    plate.textContent = label;
    plate.setAttribute('style', [
      'position: fixed', 'top: -1000px', 'left: -1000px',
      'padding: 4px 10px',
      'font: 500 11px/1.4 ui-sans-serif, system-ui, sans-serif',
      'letter-spacing: 0.08em', 'text-transform: uppercase',
      'color: rgb(var(--lam-accent))',
      'background: rgb(var(--lam-field) / 0.96)',
      'box-shadow: 0 0 0 1px rgb(var(--lam-accent) / 0.5), 0 6px 18px rgb(0 0 0 / 0.35)',
      'white-space: nowrap', 'pointer-events: none',
    ].join(';'));
    (document.querySelector('.lambda') ?? document.body).appendChild(plate);
    event.dataTransfer.setDragImage(plate, 12, 12);
    window.requestAnimationFrame(() => plate.remove());
  } catch {
    /* A drag with the browser's own picture is still a drag. */
  }
}
