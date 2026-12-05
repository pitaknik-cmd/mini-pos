'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';

const LOW_STOCK = 5; // เกณฑ์เตือนสต็อกเหลือน้อย

function money(v) {
  return Number(v).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// กันอักขระพิเศษไม่ให้ทำ HTML ของ Telegram พัง
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ส่งข้อความผ่าน API ของเราเอง (/api/telegram) — ถ้าพัง แค่ log ไว้ ไม่กระทบการขาย
async function notifyTelegram(text) {
  try {
    const res = await fetch('/api/telegram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) console.warn('Telegram แจ้งเตือนไม่สำเร็จ:', await res.text());
  } catch (err) {
    console.warn('Telegram แจ้งเตือนไม่สำเร็จ:', err);
  }
}

// งานที่ 1 + 2: แจ้ง Order เข้า แล้วค่อยแจ้งสต็อกใกล้หมด (ถ้ามี)
async function sendSaleAlerts(items, freshById, total, soldAt) {
  const time = new Date(soldAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });

  const lines = items.map(({ product, qty }) => {
    const left = freshById[product.id].stock - qty;
    return (
      `- สินค้า: ${esc(product.name)}\n` +
      `  จำนวน: ${qty} ชิ้น\n` +
      `  ราคารวม: ${money(Number(product.price) * qty)} บาท\n` +
      `  สต๊อกคงเหลือปัจจุบัน: ${left} ชิ้น`
    );
  });

  await notifyTelegram(
    `🛍️ <b>มีรายการขายใหม่!</b>\n${lines.join('\n')}\n` +
    `- ยอดรวมทั้งบิล: ${money(total)} บาท\n- เวลา: ${time}`
  );

  for (const { product, qty } of items) {
    const left = freshById[product.id].stock - qty;
    if (left <= LOW_STOCK) {
      await notifyTelegram(
        `🚨 <b>[เตือนภัย] สต๊อกสินค้าใกล้หมด!</b>\n` +
        `- สินค้า: ${esc(product.name)}\n- คงเหลือเพียง: ${left} ชิ้น\n` +
        `⚠️ กรุณาเติมสต๊อกสินค้าด่วน!`
      );
    }
  }
}

export default function SellPage() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState({}); // { productId: จำนวน }
  const [cash, setCash] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  async function loadProducts() {
    setLoading(true);
    const { data, error } = await supabase.from('products').select('*').order('name');
    if (error) setMessage({ type: 'error', text: error.message });
    else setProducts(data);
    setLoading(false);
  }

  useEffect(() => {
    loadProducts();
  }, []);

  const byId = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])), [products]);

  const items = Object.entries(cart)
    .filter(([id]) => byId[id])
    .map(([id, qty]) => ({ product: byId[id], qty }));

  const total = items.reduce((s, i) => s + Number(i.product.price) * i.qty, 0);
  const count = items.reduce((s, i) => s + i.qty, 0);
  const cashNum = Number(cash) || 0;
  const change = cashNum - total;

  const filtered = products.filter((p) =>
    `${p.name} ${p.sku}`.toLowerCase().includes(search.toLowerCase())
  );

  function addToCart(p) {
    setMessage(null);
    setCart((prev) => {
      const qty = (prev[p.id] || 0) + 1;
      if (qty > p.stock) return prev;
      return { ...prev, [p.id]: qty };
    });
  }

  function changeQty(id, delta) {
    setCart((prev) => {
      const qty = (prev[id] || 0) + delta;
      const next = { ...prev };
      if (qty <= 0) delete next[id];
      else if (qty <= (byId[id]?.stock ?? 0)) next[id] = qty;
      return next;
    });
  }

  function removeItem(id) {
    setCart((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  // ---------- ชำระเงิน ----------
  async function checkout() {
    if (!items.length || busy) return;
    if (cash !== '' && cashNum < total) {
      setMessage({ type: 'error', text: 'เงินที่รับมายังไม่พอ' });
      return;
    }

    setBusy(true);
    setMessage(null);
    const done = []; // เก็บสต็อกเดิมไว้ rollback

    try {
      // 1) ดึงสต็อกล่าสุดจากฐานข้อมูล
      const ids = items.map((i) => i.product.id);
      const { data: fresh, error } = await supabase.from('products').select('id, name, stock').in('id', ids);
      if (error) throw error;

      const freshById = Object.fromEntries(fresh.map((f) => [f.id, f]));
      const short = items.filter((i) => !freshById[i.product.id] || freshById[i.product.id].stock < i.qty);
      if (short.length) throw new Error('สต็อกไม่พอ: ' + short.map((i) => i.product.name).join(', '));

      // 2) ตัดสต็อกทีละรายการ (เช็กว่าไม่มีใครเปลี่ยนสต็อกระหว่างนี้)
      for (const { product, qty } of items) {
        const f = freshById[product.id];
        const { data, error: upErr } = await supabase
          .from('products')
          .update({ stock: f.stock - qty })
          .eq('id', f.id)
          .eq('stock', f.stock)
          .select();
        if (upErr) throw upErr;
        if (!data.length) throw new Error(`สต็อกของ ${f.name} เพิ่งถูกเปลี่ยน กรุณาลองใหม่`);
        done.push({ id: f.id, oldStock: f.stock });
      }

      // 3) บันทึกการขาย (ทุกบรรทัดใช้เวลาเดียวกัน)
      const soldAt = new Date().toISOString();
      const rows = items.map(({ product, qty }) => ({
        product_id: product.id,
        product_name: product.name,
        quantity: qty,
        total_price: Number(product.price) * qty,
        sold_at: soldAt,
      }));
      const { error: saleErr } = await supabase.from('sales').insert(rows);
      if (saleErr) throw saleErr;

      // 4) ขายสำเร็จ → แจ้ง Telegram เบื้องหลัง (ไม่ต้องรอ)
      sendSaleAlerts(items, freshById, total, soldAt);

      setMessage({
        type: 'success',
        text: `ขายสำเร็จ ${count} ชิ้น รวม ฿${money(total)}` + (cash !== '' ? ` · ทอน ฿${money(change)}` : ''),
      });
      setCart({});
      setCash('');
      loadProducts();
    } catch (err) {
      // คืนสต็อกที่ตัดไปแล้ว
      for (const d of done) {
        await supabase.from('products').update({ stock: d.oldStock }).eq('id', d.id);
      }
      setMessage({ type: 'error', text: 'ขายไม่สำเร็จ: ' + err.message });
      loadProducts();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <style>{css}</style>

      {/* แถบยอดรวมด้านบน */}
      <div className="pos-total">
        <div>
          <div className="pos-total-label">ยอดรวม ({count} ชิ้น)</div>
          <div className="pos-total-amount">฿{money(total)}</div>
        </div>
        {cash !== '' && (
          <div className={change >= 0 ? 'pos-change' : 'pos-short'}>
            {change >= 0 ? `เงินทอน ฿${money(change)}` : `เงินยังขาด ฿${money(-change)}`}
          </div>
        )}
      </div>

      {message && <div className={`alert alert-${message.type}`}>{message.text}</div>}

      <div className="pos-layout">
        {/* รายการสินค้า */}
        <section>
          <input placeholder="🔍 ค้นหาชื่อสินค้าหรือ SKU" value={search} onChange={(e) => setSearch(e.target.value)} />
          {loading ? (
            <p>กำลังโหลด...</p>
          ) : (
            <div className="pos-grid">
              {filtered.map((p) => {
                const inCart = cart[p.id] || 0;
                const out = p.stock - inCart <= 0;
                return (
                  <button key={p.id} className="pos-card" disabled={out} onClick={() => addToCart(p)}>
                    <div className="pos-card-name">{p.name}</div>
                    <div className="muted">{p.sku}</div>
                    <div className="pos-card-price">฿{money(p.price)}</div>
                    <div className={p.stock <= LOW_STOCK ? 'low-stock' : 'muted'}>
                      คงเหลือ {p.stock} {p.unit}
                    </div>
                    {inCart > 0 && <span className="pos-badge">{inCart}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* ตะกร้า */}
        <aside className="card pos-cart">
          <h2>ตะกร้า</h2>
          {items.length === 0 ? (
            <p className="muted">แตะสินค้าเพื่อเพิ่มลงตะกร้า</p>
          ) : (
            items.map(({ product: p, qty }) => (
              <div key={p.id} className="pos-line">
                <div className="pos-line-name">
                  {p.name}
                  <div className="muted">
                    ฿{money(p.price)} × {qty} = ฿{money(Number(p.price) * qty)}
                  </div>
                </div>
                <div className="pos-qty">
                  <button className="btn" onClick={() => changeQty(p.id, -1)}>−</button>
                  <span>{qty}</span>
                  <button className="btn" onClick={() => changeQty(p.id, 1)} disabled={qty >= p.stock}>+</button>
                  <button className="btn btn-danger" onClick={() => removeItem(p.id)}>ลบ</button>
                </div>
              </div>
            ))
          )}

          <label>รับเงินสด (ไม่บังคับ)</label>
          <input type="number" min="0" value={cash} onChange={(e) => setCash(e.target.value)} placeholder="0.00" />
          <div className="pos-quick">
            <button className="btn" onClick={() => setCash(String(total))}>พอดี</button>
            {[100, 500, 1000].map((v) => (
              <button key={v} className="btn" onClick={() => setCash(String(v))}>{v}</button>
            ))}
          </div>

          <button className="btn btn-primary pos-pay" disabled={!items.length || busy} onClick={checkout}>
            {busy ? 'กำลังบันทึก...' : `ชำระเงิน ฿${money(total)}`}
          </button>
        </aside>
      </div>
    </div>
  );
}

// CSS เฉพาะหน้านี้
const css = `
.pos-total{position:sticky;top:0;z-index:10;display:flex;justify-content:space-between;align-items:center;gap:16px;background:#111827;color:#fff;padding:16px 20px;border-radius:12px;margin-bottom:16px}
.pos-total-label{opacity:.75;font-size:14px}
.pos-total-amount{font-size:40px;font-weight:800;color:#22c55e;line-height:1.1}
.pos-change{font-size:20px;font-weight:700;color:#86efac}
.pos-short{font-size:20px;font-weight:700;color:#fca5a5}
.pos-layout{display:grid;grid-template-columns:1fr 360px;gap:16px;align-items:start}
@media (max-width:900px){.pos-layout{grid-template-columns:1fr}}
.pos-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px}
.pos-card{position:relative;text-align:left;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:12px;cursor:pointer;font:inherit}
.pos-card:hover:not(:disabled){border-color:#2563eb}
.pos-card:disabled{opacity:.45;cursor:not-allowed}
.pos-card-name{font-weight:600;margin-bottom:4px}
.pos-card-price{font-size:18px;font-weight:700;margin:6px 0}
.pos-badge{position:absolute;top:8px;right:8px;background:#2563eb;color:#fff;border-radius:999px;min-width:24px;height:24px;display:grid;place-items:center;font-size:13px;font-weight:700}
.pos-cart{position:sticky;top:110px}
.pos-cart h2{margin-top:0}
.pos-line{display:flex;justify-content:space-between;gap:8px;padding:8px 0;border-bottom:1px solid #f1f5f9}
.pos-line-name{flex:1;font-size:14px}
.pos-qty{display:flex;align-items:center;gap:4px}
.pos-qty .btn{padding:4px 10px}
.pos-quick{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
.pos-pay{width:100%;font-size:18px;padding:12px}
`;
