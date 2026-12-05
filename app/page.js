// app/sell/page.js

// ...

// เพิ่ม async keyword ที่ฟังก์ชัน handleSubmit
const handleSubmit = async () => {
  // ...

  // ถ้า insert sales สำเร็จ
  if (salesResult.error == null) {
    // -- ส่วนที่เพิ่ม: ส่งข้อความ New Order Alert ไป Telegram --
    try {
      const botToken = process.env.NEXT_PUBLIC_TELEGRAM_BOT_TOKEN;
      const chatId = process.env.NEXT_PUBLIC_TELEGRAM_CHAT_ID;
      
      // สร้างข้อความ New Order Alert แบบ HTML
      const orderMessage = `🛍️ <b>มีรายการขายใหม่!</b>
- สินค้า: ${product.name} 
- จำนวน: ${quantity} ชิ้น
- ราคารวม: ${totalPrice} บาท
- สต๊อกคงเหลือปัจจุบัน: ${product.stock} ชิ้น
- เวลา: ${new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}`;

      // ส่งข้อความ New Order Alert ไป Telegram แบบ async
      fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: orderMessage,
          parse_mode: 'HTML'
        })
      });

      // -- ส่วนที่เพิ่ม: ตรวจสอบ Low Stock Alert --
      if (product.stock <= 5) {
        // สร้างข้อความ Low Stock Alert แบบ HTML 
        const stockMessage = `🚨 <b>[เตือนภัย] สต๊อกสินค้าใกล้หมด!</b>
- สินค้า: ${product.name}
- คงเหลือเพียง: ${product.stock} ชิ้น
⚠️ กรุณาเติมสต๊อกสินค้าด่วน!`;

        // ส่งข้อความ Low Stock Alert ไป Telegram แบบ async
        fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: stockMessage,
            parse_mode: 'HTML' 
          })
        });
      }
    } catch (error) {
      console.error('มีปัญหาในการส่ง Telegram Notification', error);
      // ถ้า Telegram API มีปัญหา ระบบขายยังต้องทำงานต่อปกติ ไม่ throw error
    }
    // -- จบส่วนที่เพิ่ม --
    
    alert(`ขายสินค้า ${product.name} จำนวน ${quantity} ชิ้น เรียบร้อย`);
    refreshProducts();
  }
};

// ...
