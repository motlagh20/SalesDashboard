import React, { useState, useEffect, useCallback } from 'react';
import { AppUser } from '../types';
import {
  ArrowRight,
  FileText,
  Download,
  RefreshCw,
  Search,
  AlertTriangle,
  Calendar,
  Building2,
  Wallet,
  Receipt,
  Package,
  BookOpen
} from 'lucide-react';

interface Props {
  currentUser: AppUser;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  onBack?: () => void;
}

interface StatementData {
  ok?: boolean;
  source?: Record<string, any>;
  print_meta?: Record<string, any>;
  party?: Record<string, any>;
  range?: Record<string, any>;
  statement_summary?: Record<string, any>;
  overall?: Record<string, any>;
  invoices?: any[];
  invoice_summary?: Record<string, any>;
  payments?: any[];
  payment_summary?: Record<string, any>;
  goods?: any[];
  purchases?: any[];
  purchase_summary?: Record<string, any>;
  ledger?: any[];
  ledger_rows_count?: number;
  note?: string;
}

const fmtNum = (v: any) => {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('fa-IR') : '—';
};

const fmtJalali = (v: any) => {
  const s = String(v || '').trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}/${s.slice(4, 6)}/${s.slice(6, 8)}`;
  return s || '—';
};

const authHeaders = (): Record<string, string> => {
  const token = localStorage.getItem('tabarestan_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export default function ArticleStatementDashboard({ currentUser, showToast, onBack }: Props) {
  const isRep = currentUser.role === 'REPRESENTATIVE';
  const ownCode = isRep ? (currentUser.agentCode || '') : '';

  const [agents, setAgents] = useState<Array<{ agentCode: string; fullName?: string; alias?: string }>>([]);
  const [code, setCode] = useState(ownCode);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [order, setOrder] = useState<'desc' | 'asc'>('desc');
  const [orient, setOrient] = useState<'portrait' | 'landscape'>('portrait');
  const [data, setData] = useState<StatementData | null>(null);
  const [loading, setLoading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [error, setError] = useState('');
  const [section, setSection] = useState<'INVOICES' | 'PAYMENTS' | 'GOODS' | 'PURCHASES' | 'LEDGER'>('INVOICES');

  const queryString = useCallback(() => {
    const p = new URLSearchParams();
    if (from.trim()) p.set('from', from.trim());
    if (to.trim()) p.set('to', to.trim());
    p.set('order', order);
    p.set('orient', orient);
    p.set('limit', '500');
    return p.toString();
  }, [from, to, order, orient]);

  const fetchAgents = useCallback(async () => {
    try {
      const res = await fetch('/api/article/agents', { headers: authHeaders() });
      if (!res.ok) return;
      const json = await res.json();
      const list = Array.isArray(json.items) ? json.items : [];
      setAgents(list);
      if (!isRep) {
        setCode(prev => prev || (list.length > 0 ? list[0].agentCode : ''));
      }
    } catch {
      // Silently ignore; user can still query manually.
    }
  }, [isRep]);

  const fetchStatement = useCallback(async (targetCode?: string) => {
    const effective = targetCode ?? code;
    if (!effective.trim()) {
      setError('لطفاً کد نماینده را انتخاب کنید.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/article/statement/${encodeURIComponent(effective.trim())}?${queryString()}`, {
        headers: authHeaders()
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.message || 'خطا در دریافت صورتحساب از سامانه آرتیکل.');
        setData(null);
        showToast(json.message || 'خطا در دریافت صورتحساب', 'error');
        return;
      }
      setData(json);
    } catch {
      setError('خطای شبکه در ارتباط با سرور.');
      setData(null);
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    } finally {
      setLoading(false);
    }
  }, [code, queryString, showToast]);

  const downloadPdf = async () => {
    if (!code.trim()) return;
    setPdfLoading(true);
    try {
      const res = await fetch(`/api/article/statement/${encodeURIComponent(code.trim())}/pdf?${queryString()}`, {
        headers: authHeaders()
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        showToast(json.message || 'خطا در دریافت PDF صورتحساب', 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `statement-${code.trim()}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('PDF صورتحساب با موفقیت دریافت شد.', 'success');
    } catch {
      showToast('خطای شبکه در دریافت PDF', 'error');
    } finally {
      setPdfLoading(false);
    }
  };

  useEffect(() => {
    fetchAgents();
  }, [fetchAgents]);

  useEffect(() => {
    if (ownCode) {
      setCode(ownCode);
      fetchStatement(ownCode);
    }
  }, [ownCode]); // eslint-disable-line react-hooks/exhaustive-deps

  const summary = data?.statement_summary || {};
  const party = data?.party || {};
  const source = data?.source || {};
  const invoices = Array.isArray(data?.invoices) ? data.invoices : [];
  const payments = Array.isArray(data?.payments) ? data.payments : [];
  const goods = Array.isArray(data?.goods) ? data.goods : [];
  const purchases = Array.isArray(data?.purchases) ? data.purchases : [];
  const ledger = Array.isArray(data?.ledger) ? data.ledger : [];

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header */}
      <div className="bg-slate-950 text-white rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-500/20 border border-emerald-400/40">
            <FileText className="w-6 h-6 text-emerald-300" />
          </div>
          <div>
            <h2 className="text-base font-black">صورتحساب حسابداری (آرتیکل)</h2>
            <p className="text-[11px] text-slate-300 mt-0.5">
              نمایش فقط‌خواندنی اسنپ‌شات حسابداری سال {source.year || data?.print_meta?.fiscal_year || '—'} مطابق کد نمایندگی
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onBack && (
            <button type="button" onClick={onBack}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
              <ArrowRight className="w-4 h-4" />
              <span>بازگشت به داشبورد</span>
            </button>
          )}
          <button type="button" onClick={downloadPdf} disabled={pdfLoading || !code.trim()}
            className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer">
            <Download className="w-4 h-4" />
            <span>{pdfLoading ? 'در حال تهیه PDF...' : 'دریافت PDF'}</span>
          </button>
        </div>
      </div>

      {/* Filter Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div className="lg:col-span-1">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              <Building2 className="w-3.5 h-3.5 inline ml-1" />
              کد نماینده {isRep && <span className="text-rose-500">(فقط خودتان)</span>}
            </label>
            {isRep ? (
              <input type="text" value={ownCode} readOnly
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-100 text-xs font-black text-slate-700" />
            ) : (
              <select value={code} onChange={e => setCode(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white cursor-pointer">
                <option value="">انتخاب نماینده...</option>
                {agents.map(a => (
                  <option key={a.agentCode} value={a.agentCode}>
                    {a.agentCode} — {a.fullName || a.alias || ''}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1"><Calendar className="w-3.5 h-3.5 inline ml-1" />از تاریخ (جلالی)</label>
            <input type="text" value={from} onChange={e => setFrom(e.target.value)} placeholder="مثال: 1405/01/01"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1"><Calendar className="w-3.5 h-3.5 inline ml-1" />تا تاریخ (جلالی)</label>
            <input type="text" value={to} onChange={e => setTo(e.target.value)} placeholder="مثال: 1405/12/29"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">ترتیب نمایش</label>
            <select value={order} onChange={e => setOrder(e.target.value as 'desc' | 'asc')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white cursor-pointer">
              <option value="desc">جدیدترین اول</option>
              <option value="asc">قدیمی‌ترین اول</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">جهت PDF / چاپ</label>
            <select value={orient} onChange={e => setOrient(e.target.value as 'portrait' | 'landscape')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white cursor-pointer">
              <option value="portrait">عمودی</option>
              <option value="landscape">افقی</option>
            </select>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => fetchStatement()} disabled={loading || !code.trim()}
              className="flex-1 px-4 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer">
              {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              <span>نمایش صورتحساب</span>
            </button>
          </div>
        </div>
        <p className="text-[10px] text-slate-500 mt-3">
          تاریخ‌ها با قالب جلالی (مانند <span className="font-mono">1405/01/01</span> یا <span className="font-mono">14050101</span>) پذیرفته می‌شوند. جهت چاپ PDF، گزینهٔ عمودی یا افقی را انتخاب نمایید.
        </p>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-4 text-xs font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {data && (
        <>
          {/* Party + Summary */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  {party.name || 'طرف حساب'} <span className="font-mono text-emerald-700 mr-2">({party.code || code})</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-1">
                  {[party.city, party.province, party.region].filter(Boolean).join(' · ') || '—'}
                </p>
              </div>
              <div className="text-[10px] text-slate-500 text-left">
                <div>منبع: {source.name || 'ARTICLE snapshot'}{source.year ? ` · سال ${source.year}` : ''}</div>
                <div>ساخت اسنپ‌شات: {source.built_at ? String(source.built_at).slice(0, 19).replace('T', ' ') : '—'}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { label: 'مانده از قبل', value: summary.opening, color: 'text-slate-800' },
                { label: 'بدهکار (دیبت)', value: summary.debit, color: 'text-rose-700' },
                { label: 'بستانکار (کریت)', value: summary.credit, color: 'text-emerald-700' },
                { label: 'تراز پایین دوره', value: summary.closing, color: 'text-indigo-700' },
                { label: 'تعداد ردیف‌ها', value: summary.rows, color: 'text-slate-800' }
              ].map(item => (
                <div key={item.label} className="bg-slate-50 rounded-xl border border-slate-200 p-3 text-center">
                  <div className="text-[10px] font-bold text-slate-500">{item.label}</div>
                  <div className={`text-sm font-black mt-1 ${item.color}`}>{fmtNum(item.value)}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Section tabs */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="flex flex-wrap gap-2 p-3 border-b border-slate-100 bg-slate-50">
              {[
                { key: 'INVOICES', label: `فاکتورها (${invoices.length})`, icon: Receipt },
                { key: 'PAYMENTS', label: `پرداخت‌ها (${payments.length})`, icon: Wallet },
                { key: 'GOODS', label: `کالاها (${goods.length})`, icon: Package },
                { key: 'PURCHASES', label: `خریدها (${purchases.length})`, icon: Receipt },
                { key: 'LEDGER', label: `سابقه حساب (${ledger.length})`, icon: BookOpen }
              ].map(t => {
                const Icon = t.icon;
                return (
                  <button key={t.key} type="button" onClick={() => setSection(t.key as any)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                      section === t.key ? 'bg-slate-950 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}>
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="p-3 overflow-x-auto">
              {section === 'INVOICES' && (
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="p-2.5 text-right">شماره فاکتور</th>
                      <th className="p-2.5 text-right">تاریخ</th>
                      <th className="p-2.5 text-right">مجموع</th>
                      <th className="p-2.5 text-right">مبلغ نهایی</th>
                      <th className="p-2.5 text-right">مالیات</th>
                      <th className="p-2.5 text-right">پرداخت‌شده</th>
                      <th className="p-2.5 text-right">تعداد اقلام</th>
                      <th className="p-2.5 text-right">توضیح</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.length === 0 ? (
                      <tr><td colSpan={8} className="p-6 text-center text-slate-400">فاکتوری در این بازه یافت نشد.</td></tr>
                    ) : invoices.map((inv, i) => (
                      <tr key={`${inv.no}-${i}`} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="p-2.5 font-mono font-bold text-slate-900">{inv.no ?? '—'}</td>
                        <td className="p-2.5">{fmtJalali(inv.date)}</td>
                        <td className="p-2.5">{fmtNum(inv.total)}</td>
                        <td className="p-2.5 font-bold text-emerald-700">{fmtNum(inv.final_total)}</td>
                        <td className="p-2.5">{fmtNum(inv.tax)}</td>
                        <td className="p-2.5">{fmtNum(inv.paid)}</td>
                        <td className="p-2.5">{fmtNum(inv.lines)}</td>
                        <td className="p-2.5 text-slate-500 max-w-xs truncate">{inv.descr || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {section === 'PAYMENTS' && (
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="p-2.5 text-right">تاریخ</th>
                      <th className="p-2.5 text-right">شماره سند</th>
                      <th className="p-2.5 text-right">حساب</th>
                      <th className="p-2.5 text-right">مبلغ بستانکار</th>
                      <th className="p-2.5 text-right">توضیح</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.length === 0 ? (
                      <tr><td colSpan={5} className="p-6 text-center text-slate-400">پرداختی در این بازه یافت نشد.</td></tr>
                    ) : payments.map((p, i) => (
                      <tr key={`${p.id}-${i}`} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="p-2.5">{fmtJalali(p.date)}</td>
                        <td className="p-2.5 font-mono">{p.doc_no ?? '—'}</td>
                        <td className="p-2.5">{p.account_name || p.account || '—'}</td>
                        <td className="p-2.5 font-bold text-emerald-700">{fmtNum(p.credit)}</td>
                        <td className="p-2.5 text-slate-500 max-w-xs truncate">{[p.descr1, p.descr2].filter(Boolean).join(' / ') || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {section === 'GOODS' && (
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="p-2.5 text-right">کد کالا</th>
                      <th className="p-2.5 text-right">نام کالا</th>
                      <th className="p-2.5 text-right">واحد</th>
                      <th className="p-2.5 text-right">تعداد فاکتور</th>
                      <th className="p-2.5 text-right">مقدار</th>
                      <th className="p-2.5 text-right">مبلغ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {goods.length === 0 ? (
                      <tr><td colSpan={6} className="p-6 text-center text-slate-400">کالایی در این بازه یافت نشد.</td></tr>
                    ) : goods.map((g, i) => (
                      <tr key={`${g.good_code}-${i}`} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="p-2.5 font-mono">{g.good_code ?? '—'}</td>
                        <td className="p-2.5 font-bold text-slate-900">{g.good_name || '—'}</td>
                        <td className="p-2.5">{g.unit || '—'}</td>
                        <td className="p-2.5">{fmtNum(g.invoices)}</td>
                        <td className="p-2.5">{fmtNum(g.qty)}</td>
                        <td className="p-2.5 font-bold text-emerald-700">{fmtNum(g.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {section === 'PURCHASES' && (
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="p-2.5 text-right">شماره سند</th>
                      <th className="p-2.5 text-right">تاریخ</th>
                      <th className="p-2.5 text-right">نوع</th>
                      <th className="p-2.5 text-right">مجموع</th>
                      <th className="p-2.5 text-right">مبلغ نهایی</th>
                      <th className="p-2.5 text-right">پرداخت‌شده</th>
                      <th className="p-2.5 text-right">توضیح</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchases.length === 0 ? (
                      <tr><td colSpan={7} className="p-6 text-center text-slate-400">سند خریدی در این بازه یافت نشد.</td></tr>
                    ) : purchases.map((p, i) => (
                      <tr key={`${p.no}-${i}`} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="p-2.5 font-mono font-bold text-slate-900">{p.no ?? '—'}</td>
                        <td className="p-2.5">{fmtJalali(p.date)}</td>
                        <td className="p-2.5">{fmtNum(p.type)}</td>
                        <td className="p-2.5">{fmtNum(p.total)}</td>
                        <td className="p-2.5 font-bold text-indigo-700">{fmtNum(p.final_total)}</td>
                        <td className="p-2.5">{fmtNum(p.paid)}</td>
                        <td className="p-2.5 text-slate-500 max-w-xs truncate">{p.descr || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {section === 'LEDGER' && (
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="p-2.5 text-right">تاریخ</th>
                      <th className="p-2.5 text-right">شماره فاکتور</th>
                      <th className="p-2.5 text-right">شرح</th>
                      <th className="p-2.5 text-right">بدهکار</th>
                      <th className="p-2.5 text-right">بستانکار</th>
                      <th className="p-2.5 text-right">تراز جاری</th>
                      <th className="p-2.5 text-right">وضعیت</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.length === 0 ? (
                      <tr><td colSpan={7} className="p-6 text-center text-slate-400">ردیفی در این بازه یافت نشد.</td></tr>
                    ) : ledger.map((r, i) => (
                      <tr key={`${r.id}-${i}`} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="p-2.5">{fmtJalali(r.date)}</td>
                        <td className="p-2.5 font-mono font-bold text-emerald-700">
                          {r.invoice_no ? `${r.invoice_no}${r.invoice_available ? '' : ' (غیرموجود در اسنپ‌شات)'}` : '—'}
                        </td>
                        <td className="p-2.5 text-slate-600 max-w-xs truncate">{[r.descr1, r.descr2].filter(Boolean).join(' / ') || '—'}</td>
                        <td className="p-2.5">{fmtNum(r.debit)}</td>
                        <td className="p-2.5">{fmtNum(r.credit)}</td>
                        <td className="p-2.5 font-bold">{fmtNum(r.run)}</td>
                        <td className="p-2.5 text-[10px]">{r.status === 'temporary' ? 'موقت' : 'دائم'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <div className="text-[10px] text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-3">
            {data.note || 'اسنپ‌شات فقط‌خواندنی از داده‌های حسابداری آرتیکل؛ هیچ تغییری در حسابداری ثبت نمی‌شود.'}
          </div>
        </>
      )}
    </div>
  );
}
