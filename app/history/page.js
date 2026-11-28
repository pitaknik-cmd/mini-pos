'use client';

import { useEffect, useState } from 'react';
// app/history/page.js อยู่ลึก 2 ชั้นจาก root จึงต้องใช้ ../../lib
// (ถ้าสร้าง jsconfig.json แล้ว ใช้ '@/lib/supabaseClient' แทนได้)
import { supabase } from '../../lib/supabaseClient';

// จัดรูปแบบเงินบาท เช่น 1,299.00
function formatPrice(value) {
  return Number(value).toLocaleString('th-TH', { minimumFractionDigits: 2 });
}

// แสดงวันเวลาเป็นเวลาไทย เช่น 28 พ.ย. 2569 17:53
function formatDateTime(value) {
  return new Date(value).toLocaleString('th-TH', {
    timeZone: 'Asia/Bangkok',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export default function HistoryPage() {
  const [sales, setSales] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // ---------- โหลดประวัติการขาย (ล่าสุด → เก่าสุด) ----------
  async function loadSales() {
    setLoading(true);
    setError(null);
    const { data, error } = await supabase
      .from('sales')
      .select('id, product_name, quantity, total_price, sold_at')
      .order('sold_at', { ascending: false });

    if (error) setError(error.message);
    else setSales(data);
    setLoading(false);
  }

  useEffect(() => {
    loadSales();
  }, []);

  // ---------- สรุปยอด (คำนวณจากข้อมูลที่โหลดมา) ----------
  const totalRevenue = sales.reduce((sum, s) => sum + Number(s.total_price), 0);
  const totalQty = sales.reduce((sum, s) => sum + Number(s.quantity), 0);

  // style การ์ดสรุป
  const statCard = { flex: '1 1 180px', marginBottom: 0 };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h1 style={{ margin: 0 }}>ประวัติการขาย</h1>
        <button className="btn" onClick={loadSales} disabled={loading}>
          {loading ? 'กำลังโหลด...' : '↻ รีเฟรช'}
        </button>
      </div>

      {error && <div className="alert alert-error">เกิดข้อผิดพลาด: {error}</div>}

      {/* ---------- การ์ดสรุปยอดด้านบน ---------- */}
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 20 }}>
        <div className="card" style={statCard}>
          <div className="muted">ยอดขายรวมทั้งหมด</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--success)' }}>
            {formatPrice(totalRevenue)} บาท
          </div>
        </div>
        <div className="card" style={statCard}>
          <div className="muted">จำนวนรายการขาย</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 700 }}>{sales.length.toLocaleString('th-TH')}</div>
        </div>
        <div className="card" style={statCard}>
          <div className="muted">จำนวนชิ้นที่ขายได้</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 700 }}>{totalQty.toLocaleString('th-TH')}</div>
        </div>
      </div>

      {/* ---------- ตารางประวัติการขาย ---------- */}
      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        {loading ? (
          <p style={{ padding: 20 }}>กำลังโหลด...</p>
        ) : sales.length === 0 ? (
          <p style={{ padding: 20 }} className="muted">ยังไม่มีรายการขาย</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>วันเวลาที่ขาย</th>
                <th>ชื่อสินค้า</th>
                <th className="num">จำนวน</th>
                <th className="num">ยอดรวม (บาท)</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((s) => (
                <tr key={s.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(s.sold_at)}</td>
                  <td>{s.product_name}</td>
                  <td className="num">{s.quantity}</td>
                  <td className="num">{formatPrice(s.total_price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
