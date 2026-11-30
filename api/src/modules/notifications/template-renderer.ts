const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** Replaces {{var}} placeholders. Unknown variables render as empty strings. */
export function renderTemplate(template: string, vars: Record<string, string | number | undefined>, html = false): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key: string) => {
    const v = vars[key];
    if (v === undefined || v === null) return '';
    return html ? escapeHtml(String(v)) : String(v);
  });
}

/** Minimal responsive, direction-aware email layout matching the cinematic theme. */
export function emailLayout(opts: { lang: 'ar' | 'en'; title: string; bodyHtml: string; cinema: string; link?: string }): string {
  const dir = opts.lang === 'ar' ? 'rtl' : 'ltr';
  const cta = opts.link
    ? `<p style="margin:28px 0 0"><a href="${escapeHtml(opts.link)}" style="background:#e50914;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600">${opts.lang === 'ar' ? 'عرض التفاصيل' : 'View details'}</a></p>`
    : '';
  return `<!doctype html><html lang="${opts.lang}" dir="${dir}"><body style="margin:0;background:#0b0b0f;font-family:Segoe UI,Tahoma,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0b0f;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:560px;background:#16161d;border-radius:14px;overflow:hidden;border:1px solid #26262f">
<tr><td style="background:#e50914;height:4px"></td></tr>
<tr><td style="padding:28px 28px 8px;color:#fff;font-size:20px;font-weight:700" dir="${dir}">${escapeHtml(opts.title)}</td></tr>
<tr><td style="padding:8px 28px 32px;color:#c9c9d1;font-size:15px;line-height:1.7" dir="${dir}">${opts.bodyHtml}${cta}</td></tr>
<tr><td style="padding:16px 28px;background:#111117;color:#7a7a85;font-size:12px" dir="${dir}">${escapeHtml(opts.cinema)}</td></tr>
</table></td></tr></table></body></html>`;
}
