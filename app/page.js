'use client';

import { useEffect, useState } from 'react';
// app/page.js อยู่ชั้นเดียวใต้ root จึงใช้ ../lib ได้ (ถ้าสร้าง jsconfig.json แล้ว ใช้ '@/lib/supabaseClient' แทนได้)
import { supabase } from '../lib/supabaseClient';

// ค่าเริ่มต้นของฟอร์ม (ใช้ทั้งฟอร์มเพิ่มและฟอร์มแก้ไข)
const emptyForm = { sku: '', name: '', price: '', stock: '', unit: '' };

// แปลง error ของ Supabase/PostgreSQL ให้อ่านง่าย
function errorText(error) {
  if (error.code === '23505') return 'SKU นี้มีอยู่แล้ว กรุณาใช้รหัสอื่น';
  if (error.code === '23503') return 'ลบไม่ได้ เพราะสินค้านี้มีประวัติการขายอยู่';
  return error.message;
}

// จัดรูปแบบตัวเลขเงินบาท เช่น 1,299.00
function formatPrice(value) {
  return Number(value).toLocaleString('th-TH', { minimumFractionDigits: 2 });
}

export default function ProductsPage() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(emptyForm); // ฟอร์มเพิ่มสินค้า
  const [editingId, setEditingId] = useState(null); // id ของแถวที่กำลังแก้ไข
  const [editForm, setEditForm] = useState(emptyForm); // ค่าในแถวที่กำลังแก้ไข
  const [message, setMessage] = useState(null); // { type: 'success' | 'error', text }

  // ---------- โหลดสินค้าทั้งหมด ----------
  async function loadProducts() {
    setLoading(true);
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .order('sku', { ascending: true });

    if (error) setMessage({ type: 'error', text: errorText(error) });
    else setProducts(data);
    setLoading(false);
  }

  // โหลดครั้งแรกเมื่อเปิดหน้า
  useEffect(() => {
    loadProducts();
  }, []);

  // ฟังก์ชันกลางสำหรับอัปเดตค่าใน input ตาม name
  const handleChange = (setter) => (e) =>
    setter((prev) => ({ ...prev, [e.target.name]: e.target.value }));

  // แปลงค่าจากฟอร์ม (string) เป็นชนิดข้อมูลที่ตรงกับตาราง
  function toRow(f) {
    return {
      sku: f.sku.trim(),
      name: f.name.trim(),
      price: Number(f.price),
      stock: parseInt(f.stock, 10),
      unit: f.unit.trim(),
    };
  }

  // ตรวจข้อมูลเบื้องต้นก่อนส่งไปฐานข้อมูล
  function validate(row) {
    if (!row.sku || !row.name) return 'กรุณากรอก SKU และชื่อสินค้า';
    if (isNaN(row.price) || row.price < 0) return 'ราคาต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป';
    if (isNaN(row.stock) || row.stock < 0) return 'จำนวนคงเหลือต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป';
    return null;
  }

  // ---------- เพิ่มสินค้า ----------
  async function handleAdd(e) {
    e.preventDefault();
    const row = toRow(form);
    const invalid = validate(row);
    if (invalid) return setMessage({ type: 'error', text: invalid });

    const { error } = await supabase.from('products').insert(row);
    if (error) return setMessage({ type: 'error', text: errorText(error) });

    setForm(emptyForm);
    setMessage({ type: 'success', text: `เพิ่มสินค้า ${row.sku} แล้ว` });
    loadProducts();
  }

  // ---------- แก้ไขสินค้า (inline) ----------
  function startEdit(p) {
    setEditingId(p.id);
    setEditForm({
      sku: p.sku,
      name: p.name,
      price: String(p.price),
      stock: String(p.stock),
      unit: p.unit ?? '',
    });
  }

  async function saveEdit(id) {
    const row = toRow(editForm);
    const invalid = validate(row);
    if (invalid) return setMessage({ type: 'error', text: invalid });

    // .select() เพื่อเช็กว่ามีแถวถูกแก้จริง (ถ้า RLS ไม่อนุญาต จะไม่ error แต่ได้ 0 แถว)
    const { data, error } = await supabase.from('products').update(row).eq('id', id).select();
    if (error) return setMessage({ type: 'error', text: errorText(error) });
    if (!data.length) return setMessage({ type: 'error', text: 'แก้ไขไม่สำเร็จ: ไม่มีสิทธิ์ (ตรวจ RLS policy ของ UPDATE)' });

    setEditingId(null);
    setMessage({ type: 'success', text: `บันทึก ${row.sku} แล้ว` });
    loadProducts();
  }

  // ---------- ลบสินค้า ----------
  async function handleDelete(p) {
    if (!window.confirm(`ยืนยันลบสินค้า ${p.sku} - ${p.name} ?`)) return;

    const { data, error } = await supabase.from('products').delete().eq('id', p.id).select();
    if (error) return setMessage({ type: 'error', text: errorText(error) });
    if (!data.length) return setMessage({ type: 'error', text: 'ลบไม่สำเร็จ: ไม่มีสิทธิ์ (ตรวจ RLS policy ของ DELETE)' });

    setMessage({ type: 'success', text: `ลบ ${p.sku} แล้ว` });
    loadProducts();
  }

  // style สำหรับ input ในตาราง (ลบ margin จาก globals.css)
  const cellInput = { marginBottom: 0, padding: '4px 6px' };

  return (
    <div>
      <h1>สินค้า</h1>

      {/* ข้อความแจ้งผลลัพธ์ */}
      {message && <div className={`alert alert-${message.type}`}>{message.text}</div>}

      {/* ---------- ฟอร์มเพิ่มสินค้า ---------- */}
      <form className="card" onSubmit={handleAdd}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
            gap: '0 12px',
          }}
        >
          <div>
            <label>SKU</label>
            <input name="sku" value={form.sku} onChange={handleChange(setForm)} placeholder="RS-FRESH-S" />
          </div>
          <div>
            <label>ชื่อสินค้า</label>
            <input name="name" value={form.name} onChange={handleChange(setForm)} />
          </div>
          <div>
            <label>ราคา</label>
            <input name="price" type="number" step="0.01" min="0" value={form.price} onChange={handleChange(setForm)} />
          </div>
          <div>
            <label>คงเหลือ</label>
            <input name="stock" type="number" step="1" min="0" value={form.stock} onChange={handleChange(setForm)} />
          </div>
          <div>
            <label>หน่วย</label>
            <input name="unit" value={form.unit} onChange={handleChange(setForm)} placeholder="ขวด / ชิ้น" />
          </div>
        </div>
        <button type="submit" className="btn btn-primary">+ เพิ่มสินค้า</button>
      </form>

      {/* ---------- ตารางสินค้า ---------- */}
      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        {loading ? (
          <p style={{ padding: 20 }}>กำลังโหลด...</p>
        ) : products.length === 0 ? (
          <p style={{ padding: 20 }} className="muted">ยังไม่มีสินค้า</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>SKU</th>
                <th>ชื่อสินค้า</th>
                <th className="num">ราคา</th>
                <th className="num">คงเหลือ</th>
                <th>หน่วย</th>
                <th style={{ width: 170 }}></th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) =>
                editingId === p.id ? (
                  // แถวโหมดแก้ไข: เปลี่ยนข้อความเป็นช่อง input
                  <tr key={p.id}>
                    <td><input style={cellInput} name="sku" value={editForm.sku} onChange={handleChange(setEditForm)} /></td>
                    <td><input style={cellInput} name="name" value={editForm.name} onChange={handleChange(setEditForm)} /></td>
                    <td><input style={cellInput} name="price" type="number" step="0.01" min="0" value={editForm.price} onChange={handleChange(setEditForm)} /></td>
                    <td><input style={cellInput} name="stock" type="number" step="1" min="0" value={editForm.stock} onChange={handleChange(setEditForm)} /></td>
                    <td><input style={cellInput} name="unit" value={editForm.unit} onChange={handleChange(setEditForm)} /></td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="btn btn-primary" onClick={() => saveEdit(p.id)}>บันทึก</button>{' '}
                      <button className="btn" onClick={() => setEditingId(null)}>ยกเลิก</button>
                    </td>
                  </tr>
                ) : (
                  // แถวโหมดปกติ
                  <tr key={p.id}>
                    <td>{p.sku}</td>
                    <td>{p.name}</td>
                    <td className="num">{formatPrice(p.price)}</td>
                    {/* สต็อกเหลือน้อย (≤ 5) แสดงเป็นสีแดง */}
                    <td className={`num ${p.stock <= 5 ? 'low-stock' : ''}`}>{p.stock}</td>
                    <td>{p.unit}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="btn" onClick={() => startEdit(p)}>แก้ไข</button>{' '}
                      <button className="btn btn-danger" onClick={() => handleDelete(p)}>ลบ</button>
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
