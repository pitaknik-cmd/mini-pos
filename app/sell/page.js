'use client';

import { useEffect, useState } from 'react';
// app/sell/page.js อยู่ลึก 2 ชั้นจาก root จึงต้องใช้ ../../lib
// (ถ้าสร้าง jsconfig.json แล้ว ใช้ '@/lib/supabaseClient' แทนได้)
import { supabase } from '../../lib/supabaseClient';

// จัดรูปแบบเงินบาท เช่น 1,299.00
function formatPrice(value) {
  return Number(value).toLocaleString('th-TH', { minimumFractionDigits: 2 });
}

export default function SellPage() {
  const [products, setProducts] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [message, setMessage] = useState(null); // { type: 'success' | 'error', text }
  const [saving, setSaving] = useState(false); // กันกดปุ่มขายซ้ำระหว่างบันทึก

  // ---------- โหลดรายการสินค้าสำหรับ dropdown ----------
  async function loadProducts() {
    const { data, error } = await supabase
      .from('products')
      .select('id, sku, name, price, stock, unit')
      .order('name', { ascending: true });

    if (error) setMessage({ type: 'error', text: error.message });
    else setProducts(data);
  }

  useEffect(() => {
    loadProducts();
  }, []);

  // ---------- คำนวณยอดรวมอัตโนมัติ ----------
  const selected = products.find((p) => p.id === selectedId);
  const qty = parseInt(quantity, 10);
  const validQty = Number.isInteger(qty) && qty > 0;
  const total = selected && validQty ? Number(selected.price) * qty : 0;
  const notEnough = selected && validQty && qty > selected.stock;

  // ---------- กดปุ่มขาย ----------
  async function handleSell(e) {
    e.preventDefault();
    setMessage(null);

    if (!selected) return setMessage({ type: 'error', text: 'กรุณาเลือกสินค้า' });
    if (!validQty) return setMessage({ type: 'error', text: 'จำนวนต้องเป็นจำนวนเต็มมากกว่า 0' });

    setSaving(true);
    try {
      // 1) ดึง stock ล่าสุดจากฐานข้อมูล (กันกรณีข้อมูลบนหน้าจอเก่า)
      const { data: fresh, error: e1 } = await supabase
        .from('products')
        .select('stock, price, name')
        .eq('id', selected.id)
        .single();
      if (e1) throw e1;

      // 2) ตรวจว่าสต็อกพอไหม
      if (fresh.stock < qty) {
        setMessage({ type: 'error', text: `สต็อกไม่พอ: ${fresh.name} เหลือเพียง ${fresh.stock} ${selected.unit ?? ''}` });
        loadProducts();
        return;
      }

      const totalPrice = Math.round(Number(fresh.price) * qty * 100) / 100;

      // 3) ตัดสต็อก โดยมีเงื่อนไข stock ต้องยังเท่าค่าที่เพิ่งอ่านมา
      //    ถ้ามีคนขายตัดหน้าไปก่อน จะได้ 0 แถว (กันสต็อกติดลบ)
      const { data: updated, error: e2 } = await supabase
        .from('products')
        .update({ stock: fresh.stock - qty })
        .eq('id', selected.id)
        .eq('stock', fresh.stock)
        .select();
      if (e2) throw e2;
      if (!updated.length) {
        setMessage({ type: 'error', text: 'ตัดสต็อกไม่สำเร็จ (สต็อกเพิ่งเปลี่ยน หรือไม่มีสิทธิ์ UPDATE) กรุณาลองใหม่' });
        loadProducts();
        return;
      }

      // 4) บันทึกรายการขายลงตาราง sales
      const { error: e3 } = await supabase.from('sales').insert({
        product_id: selected.id,
        product_name: fresh.name,
        quantity: qty,
        total_price: totalPrice,
        sold_at: new Date().toISOString(),
      });

      // ถ้าบันทึกการขายไม่ได้ → คืนสต็อกกลับ (rollback แบบง่าย)
      if (e3) {
        await supabase
          .from('products')
          .update({ stock: updated[0].stock + qty })
          .eq('id', selected.id);
        throw e3;
      }

      // 5) สำเร็จ → แจ้งผล + รีเซ็ตฟอร์ม + โหลดสต็อกใหม่
      setMessage({
        type: 'success',
        text: `ขายสำเร็จ: ${fresh.name} × ${qty} = ${formatPrice(totalPrice)} บาท`,
      });
      setSelectedId('');
      setQuantity('1');
      loadProducts();
    } catch (err) {
      setMessage({ type: 'error', text: `เกิดข้อผิดพลาด: ${err.message}` });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <h1>ขายสินค้า</h1>

      {message && <div className={`alert alert-${message.type}`}>{message.text}</div>}

      <form className="card" onSubmit={handleSell} style={{ maxWidth: 520 }}>
        {/* ---------- เลือกสินค้า ---------- */}
        <label>สินค้า</label>
        <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
          <option value="">-- เลือกสินค้า --</option>
          {products.map((p) => (
            <option key={p.id} value={p.id} disabled={p.stock <= 0}>
              {p.name} — {formatPrice(p.price)} บาท (คงเหลือ {p.stock} {p.unit})
              {p.stock <= 0 ? ' [หมด]' : ''}
            </option>
          ))}
        </select>

        {/* ---------- จำนวน ---------- */}
        <label>จำนวน</label>
        <input
          type="number"
          min="1"
          step="1"
          max={selected ? selected.stock : undefined}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />

        {/* ---------- สรุปยอดก่อนยืนยัน ---------- */}
        <div
          style={{
            background: 'var(--bg)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 14,
            marginBottom: 16,
          }}
        >
          <div className="muted">
            ราคาต่อหน่วย: {selected ? formatPrice(selected.price) : '-'} บาท × {validQty ? qty : '-'}
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 700 }}>
            ยอดรวม {formatPrice(total)} บาท
          </div>
          {/* แจ้งเตือนทันทีถ้าจำนวนเกินสต็อก */}
          {notEnough && (
            <div className="low-stock">จำนวนเกินสต็อก (เหลือ {selected.stock} {selected.unit})</div>
          )}
        </div>

        <button
          type="submit"
          className="btn btn-primary"
          disabled={saving || !selected || !validQty || notEnough}
          style={{ width: '100%', padding: 12, fontSize: '1.1rem' }}
        >
          {saving ? 'กำลังบันทึก...' : 'ขาย'}
        </button>
      </form>
    </div>
  );
}
