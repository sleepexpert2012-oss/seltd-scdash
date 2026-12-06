import { useEffect, useMemo, useState } from 'react'
import arFile from '../data/receivable.json'
import { SKU_MAP, BASE_AS_OF, WAREHOUSES, SELL_WH, pxkTruTon } from '../lib/metrics'
import { num } from '../lib/format'
import { Money, SkuPick, vnd, today, tenNgan } from '../lib/formbits'
import { fetchSales, saveDelivery, delDelivery, deviceName } from '../lib/cloud'
import { exportRowsXlsx } from '../lib/masterFile'
import './sales.css'

/* ============================================================
   PHIẾU XUẤT KHO
   Hàng thực sự rời kho. Đây là chứng từ gốc của hai thứ khác:
   · TỒN KHO  — phiếu sau mốc kiểm kho tự trừ vào tồn khả dụng.
   · CÔNG NỢ  — mỗi phiếu có tiền sinh một khoản phải thu, hạn thu
                = ngày giao + số ngày công nợ khai ở Danh mục.
   Vì vậy phiếu xuất nằm ở nhóm kho chứ không nằm trong màn Bán hàng:
   bán là cam kết, xuất kho mới là hàng đi và tiền bắt đầu chạy.
   ============================================================ */

export default function Delivery() {
  const [db, setDb] = useState(() => ({
    customers: arFile.customers || [], deliveries: arFile.deliveries || [],
    deliveryLines: arFile.deliveryLines || [], orders: arFile.orders || [],
  }))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [form, setForm] = useState(null)

  async function nap() {
    setBusy(true)
    try { setDb(await fetchSales()) }
    catch (e) { setMsg({ t: 'warn', s: `Không tải được từ đám mây (${e.message}). Đang dùng bản đóng kèm.` }) }
    finally { setBusy(false) }
  }
  useEffect(() => { nap() }, [])

  const custName = useMemo(
    () => Object.fromEntries((db.customers || []).map(c => [c.code, c.name])), [db.customers])
  const vatOf = useMemo(
    () => Object.fromEntries((db.customers || []).map(c => [c.code, c.vat_rate ?? 0.08])), [db.customers])
  const linesOf = useMemo(() => {
    const m = {}
    for (const l of db.deliveryLines || []) (m[l.pxk] = m[l.pxk] || []).push(l)
    return m
  }, [db.deliveryLines])

  async function lam(fn, ok) {
    setBusy(true); setMsg(null)
    try { await fn(); await nap(); setForm(null); setMsg({ t: 'ok', s: ok }) }
    catch (e) { setMsg({ t: 'bad', s: `CHƯA lưu được: ${e.message}` }) }
    finally { setBusy(false) }
  }

  const sauMoc = (db.deliveries || []).filter(pxkTruTon)
  const slTru = sauMoc.reduce((a, p) => a + (p.qty || 0), 0)

  return (
    <div className="sl-page">
      <div className="m2-title">
        <div>
          <h2>Phiếu xuất kho</h2>
          <p>
            Chứng từ gốc cho cả tồn kho và công nợ: phiếu sau mốc kiểm kho tự trừ tồn,
            phiếu có tiền tự sinh khoản phải thu theo hạn công nợ của khách.
          </p>
        </div>
        <div className="sl-stamp">
          <span>Mốc kiểm kho</span><b>{BASE_AS_OF || '—'}</b>
          <i>{sauMoc.length} phiếu đang trừ tồn · {num(slTru)} sp</i>
        </div>
      </div>

      <div className="mk-tabbar">
        <div className="mk-tabs">
          <button className="on"><span className="ic" aria-hidden>⇥</span>Phiếu xuất kho
            <em>{(db.deliveries || []).length}</em></button>
        </div>
        <div className="sl-acts">
          <button className="btn-ghost" onClick={nap} disabled={busy}>⟳ Tải lại</button>
          <span className="sl-dev">Máy: {deviceName()}</span>
        </div>
      </div>

      {msg && <div className={`cf-msg t-${msg.t}`}>{msg.s}</div>}

      <PxkTab db={db} linesOf={linesOf} custName={custName} vatOf={vatOf}
        form={form} setForm={setForm} busy={busy}
        onSave={(p, lines) => lam(() => saveDelivery(p, lines), `Đã lưu phiếu ${p.pxk}.`)}
        onDel={pxk => lam(() => delDelivery(pxk), `Đã xoá phiếu ${pxk}.`)} />
    </div>
  )
}

/* ================= PHIẾU XUẤT KHO ================= */
const whName = Object.fromEntries(WAREHOUSES.map(w => [w.code, w.name]))

function PxkTab({ db, linesOf, custName, vatOf, form, setForm, busy, onSave, onDel }) {
  /* Kho mặc định: kho bán hàng đầu tiên. Trừ tồn mặc định: theo luật ngày cũ,
     để người lập phiếu bình thường không phải nghĩ, chỉ bỏ tick khi thật sự
     không muốn trừ (hàng mượn, hàng trưng bày, xuất nội bộ...). */
  const khoMacDinh = (WAREHOUSES.find(w => w.sell) || WAREHOUSES[0])?.code || ''
  const moi = () => setForm({
    pxk: '', cust: db.customers[0]?.code || '', d: today(), don: '', invoice_no: '', note: '',
    wh: khoMacDinh, tru_ton: pxkTruTon({ d: today() }),
    lines: [{ sku: '', qty: 1, price: 0, amount: 0, note: '' }],
  })
  const sua = p => setForm({
    ...p, don: p.don || '', invoice_no: p.invoice_no || '', note: p.note || '',
    /* Phiếu cũ chưa khai: hiện đúng cái nó ĐANG làm, sửa xong thì thành khai rõ.
       Không đổi hành vi, chỉ biến ngầm định thành tường minh. */
    wh: p.wh || '', tru_ton: pxkTruTon(p),
    lines: (linesOf[p.pxk] || []).map(l => ({ ...l })),
  })

  function xuat() {
    exportRowsXlsx('Phieu xuat kho.xlsx', {
      'Phieu xuat': db.deliveries.map(p => ({
        'Số phiếu': p.pxk, 'Ngày giao': p.d, 'Khách': custName[p.cust] || p.cust,
        'Thuộc đơn': p.don || '', 'Số HĐ GTGT': p.invoice_no || '',
        'Kho xuất': whName[p.wh] || p.wh || '', 'Trừ tồn': pxkTruTon(p) ? 'có' : 'không',
        'SL': p.qty || 0, 'Chưa VAT': p.amount,
        'VAT': Math.round(p.amount * (vatOf[p.cust] ?? 0.08)),
        'Phải thanh toán': p.amount + Math.round(p.amount * (vatOf[p.cust] ?? 0.08)),
        'Ghi chú': p.note || '',
      })),
      'Dong hang': db.deliveryLines.map(l => ({
        'Số phiếu': l.pxk, 'Mã SP': l.sku, 'Tên': SKU_MAP[l.sku]?.name || '',
        'SL': l.qty, 'Đơn giá': l.price, 'Thành tiền': l.amount, 'Ghi chú': l.note || '',
      })),
    })
  }

  if (form) return <PxkForm db={db} form={form} setForm={setForm} busy={busy} onSave={onSave} />

  return (
    <section className="m2-panel">
      <div className="m2-head">
        <h3>Phiếu xuất kho</h3>
        <span>
          Phiếu sau <b>{BASE_AS_OF}</b> tự trừ vào tồn kho. Phiếu trước mốc đó không trừ —
          hàng đã ra khỏi kho rồi nên không nằm trong số kiểm kho.
        </span>
        <div className="group-ctrl">
          <button className="primary" onClick={moi}>+ Phiếu xuất mới</button>
          <button onClick={xuat}>⬇ Xuất Excel</button>
        </div>
      </div>
      <div className="m2-tablewrap">
        <table className="sl-tb">
          <thead>
            <tr><th>Số phiếu</th><th>Ngày</th><th>Khách</th><th>Đơn</th><th>Số HĐ</th>
              <th className="num">SL</th><th className="num">Chưa VAT</th>
              <th className="num">Phải thu</th><th>Kho xuất</th><th>Trừ tồn</th><th /></tr>
          </thead>
          <tbody>
            {db.deliveries.map(p => {
              const vat = Math.round(p.amount * (vatOf[p.cust] ?? 0.08))
              const truTon = pxkTruTon(p)
              const khai = p.tru_ton === true || p.tru_ton === false
              return (
                <tr key={p.pxk}>
                  <td><b>{p.pxk}</b>{p.note && <small>{p.note}</small>}</td>
                  <td className="sm">{p.d}</td>
                  <td className="sm" title={custName[p.cust]}>{tenNgan(custName[p.cust], p.cust)}</td>
                  <td className="sm">{p.don || '—'}</td>
                  <td className="sm">{p.invoice_no || '—'}</td>
                  <td className="num">{num(p.qty || 0)}</td>
                  <td className="num">{p.amount ? vnd(p.amount) : <span className="dim">0</span>}</td>
                  <td className="num b">{p.amount ? vnd(p.amount + vat) : <span className="dim">0</span>}</td>
                  <td className="sm" title={whName[p.wh] || ''}>
                    {p.wh ? <>{p.wh}{!SELL_WH.has(p.wh) && <small>kho lưu trữ</small>}</>
                      : <span className="dim">—</span>}
                  </td>
                  <td className="sm">
                    {truTon ? <span className="sl-tag on">có</span>
                      : <span className="sl-tag off">không</span>}
                    {!khai && <small title="Chưa khai trên phiếu — đang suy từ ngày giao so với mốc kiểm kho">theo ngày</small>}
                  </td>
                  <td className="sl-row-act">
                    <button onClick={() => sua(p)}>Sửa</button>
                    <button className="del" disabled={busy}
                      onClick={() => confirm(`Xoá phiếu ${p.pxk}?`) && onDel(p.pxk)}>Xoá</button>
                  </td>
                </tr>
              )
            })}
            {!db.deliveries.length && (
              <tr><td colSpan={11} className="sl-empty">Chưa có phiếu xuất nào.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function PxkForm({ db, form, setForm, busy, onSave }) {
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const setLine = (i, k, v) => setForm(f => {
    const lines = f.lines.map((l, j) => (j === i ? { ...l, [k]: v } : l))
    /* Thành tiền tự tính = SL x đơn giá, nhưng CHO PHÉP sửa tay: hàng mẫu và
       quà tặng có đơn giá nhưng thành tiền 0 (chiết khấu 100%). */
    if (k === 'qty' || k === 'price') {
      lines[i].amount = Math.round((lines[i].qty || 0) * (lines[i].price || 0))
    }
    return { ...f, lines }
  })
  const them = () => setForm(f => ({ ...f, lines: [...f.lines, { sku: '', qty: 1, price: 0, amount: 0, note: '' }] }))
  const bo = i => setForm(f => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))

  const tong = form.lines.reduce((a, l) => a + (l.amount || 0), 0)
  const sl = form.lines.reduce((a, l) => a + (+l.qty || 0), 0)
  const vat = Math.round(tong * (db.customers.find(c => c.code === form.cust)?.vat_rate ?? 0.08))
  /* Nút Lưu bị khoá mà không nói vì sao thì người dùng tưởng nút hỏng.
     Liệt kê thẳng cái gì còn thiếu. */
  const thieu = [
    !form.pxk.trim() && 'số phiếu xuất',
    !form.cust && 'khách hàng',
    !form.d && 'ngày giao',
    !form.lines.some(l => l.sku) && 'ít nhất một sản phẩm (phải chọn trong danh sách gợi ý)',
    /* Phiếu có trừ tồn mà không biết xuất từ kho nào thì không biết trừ vào rổ
       nào — kho bán được hay kho lưu trữ. Bắt chọn. */
    form.tru_ton && !form.wh && 'kho xuất hàng',
  ].filter(Boolean)
  const hopLe = thieu.length === 0
  const theoNgay = pxkTruTon({ d: form.d })
  const lechNgay = !!form.tru_ton !== theoNgay
  const khoLuu = !!form.wh && !SELL_WH.has(form.wh)

  return (
    <section className="m2-panel">
      <div className="m2-head">
        <h3>{form.pxk ? `Sửa phiếu ${form.pxk}` : 'Phiếu xuất kho mới'}</h3>
        <span>Thành tiền tự tính từ SL × đơn giá — sửa tay được, để nhập hàng mẫu / quà tặng (thành tiền 0)</span>
        <div className="group-ctrl">
          <button onClick={() => setForm(null)}>Huỷ</button>
          <button className="primary" disabled={!hopLe || busy}
            onClick={() => onSave({
              pxk: form.pxk.trim(), cust: form.cust, d: form.d,
              don: form.don || null, invoice_no: form.invoice_no || null, note: form.note || null,
              wh: form.wh || null, tru_ton: !!form.tru_ton,
            }, form.lines.filter(l => l.sku).map(l => ({
              sku: l.sku, qty: +l.qty || 0, price: +l.price || 0,
              amount: +l.amount || 0, note: l.note || null,
            })))}>{busy ? 'Đang lưu…' : 'Lưu phiếu'}</button>
        </div>
      </div>
      {thieu.length > 0 && (
        <p className="sl-thieu">Chưa lưu được vì còn thiếu: <b>{thieu.join(' · ')}</b></p>
      )}

      <div className="sl-form">
        <label>Số phiếu xuất
          <input className="sl-in" value={form.pxk} placeholder="PXK008-KNTH/2026"
            onChange={e => set('pxk', e.target.value)} /></label>
        <label>Ngày giao
          <input className="sl-in" type="date" value={form.d} onChange={e => set('d', e.target.value)} /></label>
        <label>Khách hàng
          <select className="sl-in" value={form.cust} onChange={e => set('cust', e.target.value)}>
            {db.customers.map(c => <option key={c.code} value={c.code}>{c.code} — {tenNgan(c.name, c.code)}</option>)}
          </select></label>
        <label>Kho xuất hàng
          <select className="sl-in" value={form.wh || ''} onChange={e => set('wh', e.target.value)}>
            <option value="">— chưa rõ —</option>
            {WAREHOUSES.map(w => (
              <option key={w.code} value={w.code}>
                {w.code} — {w.name}{w.sell ? '' : ' (kho lưu trữ)'}
              </option>
            ))}
          </select></label>
        <label>Thuộc đơn hàng
          <select className="sl-in" value={form.don} onChange={e => set('don', e.target.value)}>
            <option value="">— không gắn đơn —</option>
            {db.orders.filter(o => o.cust === form.cust).map(o => <option key={o.code} value={o.code}>{o.code}</option>)}
          </select></label>
        <label>Số hoá đơn GTGT
          <input className="sl-in" value={form.invoice_no} placeholder="để trống nếu chưa xuất"
            onChange={e => set('invoice_no', e.target.value)} /></label>
        <label className="wide">Ghi chú
          <input className="sl-in" value={form.note} onChange={e => set('note', e.target.value)} /></label>
      </div>

      <label className="sl-tru">
        <input type="checkbox" checked={!!form.tru_ton}
          onChange={e => set('tru_ton', e.target.checked)} />
        <span>
          <b>Phiếu này trừ vào tồn kho</b>
          {(khoLuu && form.tru_ton)
            ? <i>Kho {form.wh} là kho lưu trữ — sẽ trừ vào phần hàng trưng bày / ký gửi, không trừ vào tồn bán được.</i>
            : <i>Bỏ tick khi hàng không thực sự rời kho bán: hàng mượn, chuyển kho nội bộ,
                hoặc phiếu lập lại cho đợt giao đã trừ rồi.</i>}
          {lechNgay && (
            <em>Khác với luật theo ngày: phiếu ngày {form.d} {theoNgay ? 'bình thường có trừ' : 'bình thường không trừ'} (mốc kiểm kho {BASE_AS_OF}).</em>
          )}
        </span>
      </label>

      <div className="m2-tablewrap">
        <table className="sl-tb">
          <thead>
            <tr><th style={{ minWidth: 260 }}>Sản phẩm</th><th className="num">SL</th>
              <th className="num">Đơn giá</th><th className="num">Thành tiền</th><th>Ghi chú</th><th /></tr>
          </thead>
          <tbody>
            {form.lines.map((l, i) => (
              <tr key={i}>
                <td><SkuPick value={l.sku} onChange={v => setLine(i, 'sku', v)} /></td>
                <td className="num"><input className="sl-in num sm" type="number" min="0" value={l.qty}
                  onChange={e => setLine(i, 'qty', +e.target.value)} /></td>
                <td className="num"><Money value={l.price} onChange={v => setLine(i, 'price', v)} /></td>
                <td className="num"><Money value={l.amount} onChange={v => setLine(i, 'amount', v)} /></td>
                <td><input className="sl-in" value={l.note || ''}
                  onChange={e => setLine(i, 'note', e.target.value)} /></td>
                <td className="sl-row-act">
                  <button className="del" onClick={() => bo(i)}>×</button></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td><button className="sl-add" onClick={them}>+ Thêm dòng</button></td>
              <td className="num b">{num(sl)}</td><td />
              <td className="num b">{vnd(tong)}</td>
              <td colSpan={2} className="sm">
                VAT {vnd(vat)} · <b>phải thu {vnd(tong + vat)}</b>
              </td></tr>
          </tfoot>
        </table>
      </div>
    </section>
  )
}
