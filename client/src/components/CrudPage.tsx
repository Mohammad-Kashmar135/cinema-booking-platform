import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { fromLocalInput, toLocalInput } from '../lib/format';
import { ConfirmDialog, Empty, ErrorBox, Field, Modal, Spinner } from './ui';

export interface FieldDef {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'textarea' | 'select' | 'checkbox' | 'datetime' | 'date' | 'multiselect';
  options?: { value: string; label: string }[];
  required?: boolean;
  hint?: string;
  span?: boolean;
  ltr?: boolean;
  min?: number;
  max?: number;
  showIf?: (values: Values) => boolean;
}
export type Values = Record<string, unknown>;

export interface Column<T> {
  label: string;
  render: (row: T) => ReactNode;
}

/** Converts form values to an API payload: datetimes → ISO, numbers → numbers, empty → undefined/null. */
export function formToPayload(fields: FieldDef[], values: Values, nullEmpty = false): Values {
  const out: Values = {};
  for (const f of fields) {
    if (f.showIf && !f.showIf(values)) continue;
    const v = values[f.name];
    if (f.type === 'checkbox') out[f.name] = Boolean(v);
    else if (f.type === 'number') out[f.name] = v === '' || v === undefined || v === null ? (nullEmpty ? null : undefined) : Number(v);
    else if (f.type === 'datetime') out[f.name] = v ? fromLocalInput(String(v)) : nullEmpty ? null : undefined;
    else if (f.type === 'multiselect') out[f.name] = (v as string[]) ?? [];
    else out[f.name] = v === '' || v === undefined ? (nullEmpty ? null : undefined) : v;
  }
  return out;
}

export function rowToForm(fields: FieldDef[], row: Values | null): Values {
  const out: Values = {};
  for (const f of fields) {
    const v = row?.[f.name];
    if (f.type === 'datetime') out[f.name] = v ? toLocalInput(String(v)) : '';
    else if (f.type === 'date') out[f.name] = v ? String(v).slice(0, 10) : '';
    else if (f.type === 'checkbox') out[f.name] = v === undefined ? true : Boolean(v);
    else if (f.type === 'multiselect') out[f.name] = (v as string[]) ?? [];
    else out[f.name] = v ?? '';
  }
  return out;
}

export function FormFields({ fields, values, onChange }: { fields: FieldDef[]; values: Values; onChange: (v: Values) => void }) {
  const set = (name: string, v: unknown) => onChange({ ...values, [name]: v });
  return (
    <div className="form-grid">
      {fields
        .filter((f) => !f.showIf || f.showIf(values))
        .map((f) => {
          const v = values[f.name];
          const cls = `${f.span || f.type === 'textarea' ? 'span-all' : ''}`;
          if (f.type === 'checkbox')
            return (
              <label key={f.name} className={`check ${cls}`}>
                <input type="checkbox" checked={Boolean(v)} onChange={(e) => set(f.name, e.target.checked)} />
                {f.label}
              </label>
            );
          return (
            <Field key={f.name} label={f.label + (f.required ? ' *' : '')} hint={f.hint} className={cls}>
              {f.type === 'textarea' ? (
                <textarea className="input" value={String(v ?? '')} onChange={(e) => set(f.name, e.target.value)} required={f.required} dir="auto" />
              ) : f.type === 'select' ? (
                <select className="input" value={String(v ?? '')} onChange={(e) => set(f.name, e.target.value)} required={f.required}>
                  {!f.required && <option value="">—</option>}
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : f.type === 'multiselect' ? (
                <select
                  className="input"
                  multiple
                  size={Math.min(6, f.options?.length ?? 4)}
                  value={(v as string[]) ?? []}
                  onChange={(e) => set(f.name, [...e.target.selectedOptions].map((o) => o.value))}
                  style={{ minHeight: 120 }}
                >
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className={`input ${f.ltr ? 'ltr' : ''}`}
                  type={f.type === 'number' ? 'number' : f.type === 'datetime' ? 'datetime-local' : f.type === 'date' ? 'date' : 'text'}
                  value={String(v ?? '')}
                  min={f.min}
                  max={f.max}
                  onChange={(e) => set(f.name, e.target.value)}
                  required={f.required}
                  dir={f.ltr ? 'ltr' : 'auto'}
                />
              )}
            </Field>
          );
        })}
    </div>
  );
}

interface Props<T extends { id: string }> {
  title: string;
  queryKey: unknown[];
  load: () => Promise<T[]>;
  columns: Column<T>[];
  fields: FieldDef[];
  create?: (payload: Values) => Promise<unknown>;
  update?: (row: T, payload: Values) => Promise<unknown>;
  remove?: (row: T) => Promise<unknown>;
  rowActions?: (row: T, refresh: () => void) => ReactNode;
  defaults?: Values;
  intro?: ReactNode;
  embedded?: boolean;
}

export function CrudPage<T extends { id: string }>(p: Props<T>) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: p.queryKey, queryFn: p.load });
  const [editing, setEditing] = useState<T | 'new' | null>(null);
  const [values, setValues] = useState<Values>({});
  const [formError, setFormError] = useState<unknown>(null);
  const [deleting, setDeleting] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: p.queryKey });

  const open = (row: T | 'new') => {
    setFormError(null);
    setEditing(row);
    setValues(row === 'new' ? { ...rowToForm(p.fields, null), ...(p.defaults ?? {}) } : rowToForm(p.fields, row as unknown as Values));
  };

  const Head = p.embedded ? 'h2' : 'h1';
  return (
    <section className={p.embedded ? 'section' : undefined}>
      <div className="page-head">
        <Head>{p.title}</Head>
        {p.create && (
          <button className="btn primary" onClick={() => open('new')}>
            {t('common.add')}
          </button>
        )}
      </div>
      {p.intro}
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorBox error={error} />
      ) : !data?.length ? (
        <Empty title={t('common.nothingYet')} />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                {p.columns.map((c) => (
                  <th key={c.label}>{c.label}</th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.id}>
                  {p.columns.map((c) => (
                    <td key={c.label}>{c.render(row)}</td>
                  ))}
                  <td>
                    <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                      {p.rowActions?.(row, refresh)}
                      {p.update && (
                        <button className="btn sm" onClick={() => open(row)}>
                          {t('common.edit')}
                        </button>
                      )}
                      {p.remove && (
                        <button className="btn sm danger" onClick={() => setDeleting(row)}>
                          {t('common.delete')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <Modal title={editing === 'new' ? t('common.add') : t('common.edit')} onClose={() => setEditing(null)} wide>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setFormError(null);
              try {
                if (editing === 'new') await p.create!(formToPayload(p.fields, values));
                else await p.update!(editing, formToPayload(p.fields, values, true));
                setEditing(null);
                refresh();
              } catch (err) {
                setFormError(err);
              } finally {
                setBusy(false);
              }
            }}
          >
            <FormFields fields={p.fields} values={values} onChange={setValues} />
            <ErrorBox error={formError} />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn ghost" onClick={() => setEditing(null)}>
                {t('common.cancel')}
              </button>
              <button className="btn primary" disabled={busy}>
                {t('common.save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleting && (
        <ConfirmDialog
          title={t('common.delete')}
          body={t('common.deleteConfirm')}
          confirmLabel={t('common.delete')}
          danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await p.remove!(deleting);
            refresh();
          }}
        />
      )}
    </section>
  );
}
