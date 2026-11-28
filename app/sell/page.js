'use client';

import { useEffect, useState } from 'react';
// app/sell/page.js อยู่ลึก 2 ชั้นจาก root จึงใช้ ../../lib
import { supabase } from '../../lib/supabaseClient';

// จัดรูปแบบเงินบาท เช่น 1,299.00
function fmt(value) {
  return Number(value).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function SellPage() {
  const [products, setProducts] = useState([]);
  const [cart, setCart] = useState([]); // [{ id, sku, name, price, unit, stock, qty }]
  const [search, setSearch] = useState('');
  const [cash, setCash] = useState(''); // เงินที่รับจากลูกค้า (ไม่บังคับกรอก)
  const [message, setMessage] = useState(null); // { type: 'success' | 'error', text }
  const [saving, setSaving] = useState(false);

  // ---------- โหลดสินค้า ----------
  async function loadProducts() {
    const { data, error } = await supabase
      .from('products')
      .select('id, sku, name, price, stock, unit')
      .order('sku', { ascending: true });
    if (error) setMessage({ type: 'error', text: error.message });
    else setProducts(data);
  }

  useEffect(() => {
    loadProducts();
  }, []);

  // ---------- จัดการตะกร้า ----------
  const qtyInCart = (id) => cart.find((i) => i.id === id)?.qty ?? 0;

  function addToCart(p) {
    setMessage(null);
    const inCart = qtyInCart(p.id);
    if (inCart >= p.stock) {
      setMessage({ type: 'error', text: `${p.name} เหลือเพียง ${p.stock} ${p.unit ?? ''}` });
      return;
    }
    setCart((prev) =>
      inCart
        ? prev.map((i) => (i.id === p.id ? { ...i, qty: i.qty + 1 } : i))
        : [...prev, { id: p.id, sku: p.sku, name: p.name, price: Number(p.price), unit: p.unit, stock: p.stock, qty: 1 }]
    );
  }

  // เพิ่ม/ลดจำนวน (ไม่เกินสต็อก, ถ้าเหลือ 0 ให้เอาออกจากตะกร้า)
  function changeQty(id, delta) {
    setCart((prev) =>
      prev
        .map((i) => (i.id === id ? { ...i, qty: Math.min(i.qty + delta, i.stock) } : i))
        .filter((i) => i.qty > 0)
    );
  }

  const removeItem = (id) => setCart((prev) => prev.filter((i) => i.id !== id));

  function clearCart() {
    setCart([]);
    setCash('');
    setMessage(null);
  }

  // ---------- คำนวณยอด ----------
  const total = cart.reduce((sum, i) => sum + i.price * i.qty, 0);
  const totalQty = cart.reduce((sum, i) => sum + i.qty, 0);
  const cashNum = cash === '' ? null : Number(cash);
  const change = cashNum !== null ? cashNum - total : null;
  const cashShort = change !== null && change < 0;

  // คืนสต็อกให้รายการที่ตัดไปแล้ว (ใช้เมื่อขั้นตอนถัดไปล้มเหลว)
  async function rollback(done) {
    for (const d of done) {
      await supabase.from('products').update({ stock: d.newStock + d.qty }).eq('id', d.id);
    }
  }

  // ---------- ชำระเงิน ----------
  async function checkout() {
    if (!cart.length) return;
    setSaving(true);
    setMessage(null);
    const done = []; // รายการที่ตัดสต็อกสำเร็จแล้ว

    try {
      // 1) ดึงสต็อกและราคาล่าสุดของทุกสินค้าในตะกร้า
      const { data: fresh, error: e1 } = await supabase
        .from('products')
        .select('id, name, price, stock')
        .in('id', cart.map((i) => i.id));
      if (e1) throw e1;
      const freshMap = Object.fromEntries(fresh.map((f) => [f.id, f]));

      // 2) ตรวจว่าทุกรายการมีสต็อกพอ
      const short = cart.filter((i) => !freshMap[i.id] || freshMap[i.id].stock < i.qty);
      if (short.length) {
        setMessage({
          type: 'error',
          text: 'สต็อกไม่พอ: ' + short.map((i) => `${i.name} (เหลือ ${freshMap[i.id]?.stock ?? 0})`).join(', '),
        });
        loadProducts();
        return;
      }

      // 3) ตัดสต็อกทีละรายการ (เงื่อนไข stock ต้องยังเท่าเดิม กันขายตัดหน้า)
      for (const item of cart) {
        const f = freshMap[item.id];
        const { data: updated, error } = await supabase
          .from('products')
          .update({ stock: f.stock - item.qty })
          .eq('id', item.id)
          .eq('stock', f.stock)
          .select('id, stock');
        if (error || !updated.length) {
          await rollback(done);
          throw new Error(error?.message ?? `ตัดสต็อก ${item.name} ไม่สำเร็จ (สต็อกเพิ่งเปลี่ยน หรือไม่มีสิทธิ์ UPDATE) กรุณาลองใหม่`);
        }
        done.push({ id: item.id, qty: item.qty, newStock: updated[0].stock });
      }

      // 4) บันทึกการขาย: 1 สินค้า = 1 แถวใน sales, ทั้งบิลใช้ sold_at เดียวกัน
      const soldAt = new Date().toISOString();
      const rows = cart.map((item) => ({
        product_id: item.id,
        product_name: freshMap[item.id].name,
        quantity: item.qty,
        total_price: Math.round(Number(freshMap[item.id].price) * item.qty * 100) / 100,
        sold_at: soldAt,
      }));
      const { error: e3 } = await supabase.from('sales').insert(rows);
      if (e3) {
        await rollback(done);
        throw e3;
      }

      // 5) สำเร็จ → แจ้งผล + ล้างตะกร้า + โหลดสต็อกใหม่
      const billTotal = rows.reduce((s, r) => s + r.total_price, 0);
      setMessage({
        type: 'success',
        text:
          `✅ ขายสำเร็จ ${rows.length} รายการ ยอดรวม ${fmt(billTotal)} บาท` +
          (change !== null && change >= 0 ? ` · เงินทอน ${fmt(change)} บาท` : ''),
      });
      setCart([]);
      setCash('');
      loadProducts();
    } catch (err) {
      setMessage({ type: 'error', text: `ขายไม่สำเร็จ: ${err.message}` });
      loadProducts();
    } finally {
      setSaving(false);
    }
  }

  // กรองสินค้าตามคำค้นหา (ชื่อหรือ SKU)
  const keyword = search.trim().toLowerCase();
  const filtered = products.filter(
    (p) => !keyword || p.name.toLowerCase().includes(keyword) || p.sku.toLowerCase().includes(keyword)
  );

  return (
    <div>
      <style>{css}</style>

      {/* ---------- แถบยอดชำระ (ตัวใหญ่ ติดด้านบนตลอด) ---------- */}
      <div className="pos-total">
        <div>
          <div className="pos-label">ยอดชำระ</div>
          <div className="pos-total-amount">฿{fmt(total)}</div>
          <div className="pos-label">
            {cart.length} รายการ · {totalQty} ชิ้น
          </div>
        </div>
        {change !== null && (
          <div className="pos-change">
            <div className="pos-label">{cashShort ? 'เงินยังขาด' : 'เงินทอน'}</div>
            <div className={`pos-change-amount ${cashShort ? 'short' : ''}`}>฿{fmt(Math.abs(change))}</div>
            <div className="pos-label">รับเงิน ฿{fmt(cashNum)}</div>
          </div>
        )}
      </div>

      {message && <div className={`alert alert-${message.type}`}>{message.text}</div>}

      <div className="pos-grid">
        {/* ---------- ฝั่งซ้าย: เลือกสินค้า ---------- */}
        <section>
          <input
            placeholder="🔍 ค้นหาชื่อสินค้าหรือ SKU..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="pos-products">
            {filtered.map((p) => {
              const available = p.stock - qtyInCart(p.id); // สต็อกที่ยังหยิบเพิ่มได้
              return (
                <button
                  type="button"
                  key={p.id}
                  className="pos-product"
                  disabled={available <= 0}
                  onClick={() => addToCart(p)}
                >
                  <span className="pos-product-name">{p.name}</span>
                  <span className="pos-product-price">฿{fmt(p.price)}</span>
                  <span className={`pos-product-stock ${available <= 5 ? 'low' : ''}`}>
                    {available <= 0 ? 'หมด' : `เหลือ ${available} ${p.unit ?? ''}`}
                  </span>
                </button>
              );
            })}
            {filtered.length === 0 && <p className="muted">ไม่พบสินค้า</p>}
          </div>
        </section>

        {/* ---------- ฝั่งขวา: ตะกร้า + ชำระเงิน ---------- */}
        <section className="card pos-cart">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2>🛒 ตะกร้า</h2>
            {cart.length > 0 && (
              <button type="button" className="pos-link" onClick={clearCart}>
                ล้างตะกร้า
              </button>
            )}
          </div>

          {cart.length === 0 ? (
            <p className="muted">กดที่สินค้าทางซ้ายเพื่อเพิ่มลงตะกร้า</p>
          ) : (
            cart.map((i) => (
              <div className="pos-line" key={i.id}>
                <div>
                  <div style={{ fontWeight: 600 }}>{i.name}</div>
                  <div className="muted">
                    ฿{fmt(i.price)} / {i.unit}
                  </div>
                </div>
                <div className="pos-line-sub">฿{fmt(i.price * i.qty)}</div>
                <div className="pos-line-controls">
                  <button type="button" className="pos-qty-btn" onClick={() => changeQty(i.id, -1)}>
                    −
                  </button>
                  <strong style={{ minWidth: 24, textAlign: 'center' }}>{i.qty}</strong>
                  <button
                    type="button"
                    className="pos-qty-btn"
                    onClick={() => changeQty(i.id, 1)}
                    disabled={i.qty >= i.stock}
                  >
                    +
                  </button>
                </div>
                <button type="button" className="pos-link" style={{ justifySelf: 'end' }} onClick={() => removeItem(i.id)}>
                  ลบออก
                </button>
              </div>
            ))
          )}

          {/* ---------- รับเงิน (ไม่บังคับ) ---------- */}
          {cart.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <label>รับเงินจากลูกค้า (บาท)</label>
              <input
                type="number"
                min="0"
                step="any"
                value={cash}
                onChange={(e) => setCash(e.target.value)}
                placeholder="ไม่กรอกก็ได้"
              />
              <div className="pos-cash-quick">
                <button type="button" className="btn" onClick={() => setCash(String(total))}>
                  พอดี
                </button>
                {[100, 500, 1000].map((v) => (
                  <button type="button" key={v} className="btn" onClick={() => setCash(String(v))}>
                    ฿{v}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary pos-checkout"
            onClick={checkout}
            disabled={saving || cart.length === 0 || cashShort}
          >
            {saving ? 'กำลังบันทึก...' : `ชำระเงิน ฿${fmt(total)}`}
          </button>
        </section>
      </div>
    </div>
  );
}

// ---------- CSS เฉพาะหน้านี้ ----------
const css = `
.pos-total {
  position: sticky; top: 0; z-index: 10;
  display: flex; justify-content: space-between; align-items: flex-end;
  flex-wrap: wrap; gap: 16px;
  background: #111827; color: #fff;
  border-radius: 14px; padding: 20px 28px; margin-bottom: 20px;
  box-shadow: 0 6px 20px rgba(0,0,0,.15);
}
.pos-label { font-size: 1rem; opacity: .75; }
.pos-total-amount {
  font-size: clamp(2.6rem, 8vw, 4.8rem); font-weight: 800; line-height: 1.1;
  color: #4ade80; font-variant-numeric: tabular-nums;
}
.pos-change { text-align: right; }
.pos-change-amount {
  font-size: clamp(1.8rem, 5vw, 3rem); font-weight: 700;
  color: #facc15; font-variant-numeric: tabular-nums;
}
.pos-change-amount.short { color: #f87171; }

.pos-grid { display: grid; grid-template-columns: 1fr 380px; gap: 20px; align-items: start; }
@media (max-width: 820px) { .pos-grid { grid-template-columns: 1fr; } }

.pos-products { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
.pos-product {
  display: flex; flex-direction: column; gap: 4px; text-align: left;
  padding: 14px; border: 2px solid var(--border); border-radius: 10px;
  background: #fff; cursor: pointer; font-family: inherit; font-size: .95rem;
  transition: border-color .15s, transform .05s;
}
.pos-product:hover:not(:disabled) { border-color: var(--primary); }
.pos-product:active:not(:disabled) { transform: scale(.97); }
.pos-product:disabled { opacity: .45; cursor: not-allowed; }
.pos-product-name { font-weight: 600; min-height: 2.8em; }
.pos-product-price { font-size: 1.3rem; font-weight: 700; color: var(--primary); }
.pos-product-stock { font-size: .85rem; color: var(--muted); }
.pos-product-stock.low { color: var(--danger); font-weight: 600; }

.pos-cart h2 { margin: 0 0 8px; font-size: 1.2rem; }
.pos-line {
  display: grid; grid-template-columns: 1fr auto; gap: 8px; align-items: center;
  padding: 12px 0; border-bottom: 1px solid var(--border);
}
.pos-line-sub { font-weight: 700; text-align: right; font-size: 1.1rem; }
.pos-line-controls { display: flex; align-items: center; gap: 8px; }
.pos-qty-btn {
  width: 36px; height: 36px; border-radius: 8px; border: 1px solid var(--border);
  background: #fff; font-size: 1.2rem; cursor: pointer;
}
.pos-qty-btn:disabled { opacity: .4; cursor: not-allowed; }
.pos-link { background: none; border: none; color: var(--danger); cursor: pointer; font-size: .9rem; }
.pos-cash-quick { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
.pos-checkout { width: 100%; padding: 16px; font-size: 1.3rem; font-weight: 700; margin-top: 8px; }
`;
