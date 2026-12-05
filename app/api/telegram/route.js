// app/api/telegram/route.js
// ทำงานฝั่ง server เท่านั้น → Bot Token ไม่หลุดไปที่เบราว์เซอร์
export async function POST(request) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    return Response.json(
      { ok: false, error: 'ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID' },
      { status: 500 }
    );
  }

  try {
    const { text } = await request.json();
    if (!text) return Response.json({ ok: false, error: 'ไม่มีข้อความ' }, { status: 400 });

    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
    });
    const data = await res.json();
    return Response.json(data, { status: res.ok ? 200 : 502 });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
