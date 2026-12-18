import { toast } from 'sonner';

// Toasts that name an entry or a vault. Locking the vault takes them away, so no
// name stays on the page once it is locked.
const shown = new Set<string | number>();

/** A success toast that names something in the vault; gone when the vault locks. */
export function vaultToast(message: string): void {
  const id = toast.success(message, {
    onDismiss: (t) => shown.delete(t.id),
    onAutoClose: (t) => shown.delete(t.id),
  });
  shown.add(id);
}

/** Takes away every toast that names something in the vault. */
export function dismissVaultToasts(): void {
  for (const id of shown) toast.dismiss(id);
  shown.clear();
}
