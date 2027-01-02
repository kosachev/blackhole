import { Dialog } from "../../shared/components/Dialog";
import { CloseIcon } from "../../shared/components/Icons";

export type ShortcutsDialogProps = {
  open: boolean;
  onClose: () => void;
};

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  return (
    <Dialog open={open} onRequestClose={onClose} className="modal modal-sm" ariaLabelledBy="shortcuts-title">
      <div class="modal-head">
        <h2 id="shortcuts-title">Горячие клавиши</h2>
        <button type="button" class="btn-ghost btn-sm icon-only" aria-label="Закрыть" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div class="modal-body">
        <dl class="shortcuts-list">
          <div class="kv-row">
            <dt>Поиск в активной таблице</dt>
            <dd>
              <kbd class="kbd-hint">/</kbd>
            </dd>
          </div>
          <div class="kv-row">
            <dt>Обновить активный раздел</dt>
            <dd>
              <kbd class="kbd-hint">R</kbd>
            </dd>
          </div>
          <div class="kv-row">
            <dt>Перейти к KPI менеджеров</dt>
            <dd>
              <kbd class="kbd-hint">Alt + 1</kbd>
            </dd>
          </div>
          <div class="kv-row">
            <dt>Перейти к Стоимости СДЭК</dt>
            <dd>
              <kbd class="kbd-hint">Alt + 2</kbd>
            </dd>
          </div>
          <div class="kv-row">
            <dt>Перейти к Зависаниям СДЭК</dt>
            <dd>
              <kbd class="kbd-hint">Alt + 3</kbd>
            </dd>
          </div>
          <div class="kv-row">
            <dt>Открыть эту справку</dt>
            <dd>
              <kbd class="kbd-hint">?</kbd>
            </dd>
          </div>
        </dl>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn-primary btn-sm" onClick={onClose}>
          Понятно
        </button>
      </div>
    </Dialog>
  );
}
