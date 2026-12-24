// Thai box-factory names for the demo data (pnpm how-to:data). Every name is made up.
// Each English string in scripts/readme-assets/demo-data.mjs is swapped for its
// Thai pair before seeding, so both data sets share one set of seeding steps.
// prettier-ignore
const PRODUCTS = [
  ["RICE-JAS-5KG", "BX5-BAKE-60", "Jasmine Rice 5 kg", "กล่องเบเกอรี่ 5 ชั้น 60×40×40"],
  ["RICE-JAS-25KG", "BX5-HVY-80", "Jasmine Rice 25 kg", "กล่องงานหนัก 5 ชั้น 80×60×50"],
  ["RICE-STK-2KG", "BX3-BAKE-30", "Sticky Rice 2 kg × 10", "กล่องเบเกอรี่ 3 ชั้น 30×20×15"],
  ["CCM-400-24", "BX3-COCO-24", "Coconut Milk 400 ml × 24", "กล่องกะทิ 24 กระป๋อง"],
  ["CCM-1L-12", "BX3-COCO-12", "Coconut Milk 1 L × 12", "กล่องกะทิ 12 กล่อง"],
  ["FSS-700-12", "BX5-SAUCE-12", "Fish Sauce 700 ml × 12", "กล่องน้ำปลา 12 ขวด"],
  ["OYS-600-12", "BX5-OYS-12", "Oyster Sauce 600 ml × 12", "กล่องซอสหอยนางรม 12 ขวด"],
  ["SOY-1L-12", "BX5-SOY-12", "Light Soy Sauce 1 L × 12", "กล่องซีอิ๊ว 12 ขวด"],
  ["SCS-300-12", "BX3-CHILI-12", "Sweet Chili Sauce 300 ml × 12", "กล่องน้ำจิ้มไก่ 12 ขวด"],
  ["SRI-450-12", "BX3-SRI-12", "Sriracha Sauce 450 ml × 12", "กล่องซอสพริก 12 ขวด"],
  ["CRP-GRN-400", "BX3-CUR-G24", "Green Curry Paste 400 g × 24", "กล่องพริกแกงเขียวหวาน"],
  ["CRP-RED-400", "BX3-CUR-R24", "Red Curry Paste 400 g × 24", "กล่องพริกแกงแดง"],
  ["CRP-MAS-400", "BX3-CUR-M24", "Massaman Curry Paste 400 g × 24", "กล่องพริกแกงมัสมั่น"],
  ["TMR-454-24", "BX3-TMR-24", "Tamarind Paste 454 g × 24", "กล่องน้ำมะขามเปียก"],
  ["PLS-1KG-10", "BX5-SUGAR-10", "Palm Sugar 1 kg × 10", "กล่องน้ำตาล 10 ถุง"],
  ["NDL-TY-30", "BX3-NDL-T30", "Tom Yum Instant Noodles × 30", "กล่องบะหมี่ต้มยำ 30 ซอง"],
  ["NDL-GC-30", "BX3-NDL-C30", "Green Curry Instant Noodles × 30", "กล่องบะหมี่แกงเขียวหวาน 30 ซอง"],
  ["RVM-200-30", "BX3-VRM-30", "Rice Vermicelli 200 g × 30", "กล่องเส้นหมี่ 30 ห่อ"],
  ["RST-375-20", "BX3-RST-20", "Rice Stick Noodles 375 g × 20", "กล่องเส้นเล็ก 20 ห่อ"],
  ["MJU-1L-12", "BX5-MGO-12", "Mango Juice 1 L × 12", "กล่องน้ำมะม่วง 12 กล่อง"],
  ["GJU-1L-12", "BX5-GVA-12", "Guava Juice 1 L × 12", "กล่องน้ำฝรั่ง 12 กล่อง"],
  ["CWT-330-24", "BX3-CWT-24", "Coconut Water 330 ml × 24", "กล่องน้ำมะพร้าว 24 ขวด"],
  ["TTM-400-24", "BX3-TEA-24", "Thai Tea Mix 400 g × 24", "กล่องชาไทย 24 ถุง"],
  ["CFM-30-24", "BX3-CFE-24", "Instant Coffee Mix 30 sachets × 24", "กล่องกาแฟ 24 ห่อ"],
  ["SDW-325-24", "BX5-SODA-24", "Soda Water 325 ml × 24", "กล่องโซดา 24 ขวด"],
  ["DWT-600-24", "BX5-WTR-24", "Drinking Water 600 ml × 24", "กล่องน้ำดื่ม 24 ขวด"],
  ["RBO-1L-12", "BX5-OIL-12", "Rice Bran Oil 1 L × 12", "กล่องน้ำมันรำข้าว 12 ขวด"],
  ["RCK-100-40", "BX3-CRK-40", "Rice Crackers 100 g × 40", "กล่องข้าวเกรียบ 40 ซอง"],
  ["CSV-150-24", "BX3-CSV-24", "Cassava Chips 150 g × 24", "กล่องมันสำปะหลังทอด"],
  ["DMG-100-50", "BX3-DMG-50", "Dried Mango 100 g × 50", "กล่องมะม่วงอบแห้ง"],
  ["BMB-540-24", "BX5-BMB-24", "Bamboo Shoots 540 g × 24", "กล่องหน่อไม้กระป๋อง"],
  ["SWC-425-24", "BX5-CORN-24", "Sweet Corn 425 g × 24", "กล่องข้าวโพดกระป๋อง"],
  ["TFU-300-24", "BXW-TOFU-24", "Silken Tofu 300 g × 24", "กล่องกันชื้น เต้าหู้"],
  ["YGD-180-48", "BXW-YOG-48", "Yogurt Drink 180 ml × 48", "กล่องกันชื้น นมเปรี้ยว"],
  ["FBL-1KG-10", "BXW-FISH-10", "Fish Balls 1 kg × 10", "กล่องกันชื้น ลูกชิ้นปลา"],
  ["CCJ-1L-12", "BXW-CCJ-12", "Chilled Coconut Juice 1 L × 12", "กล่องกันชื้น น้ำมะพร้าว"],
];

// prettier-ignore
const WORDS = {
  bags: "มัด", sacks: "มัด", cases: "มัด",
  Ambient: "แห้ง", Chilled: "ควบคุมความชื้น",
  "Main Warehouse A": "คลังสินค้า A", "Cold Store B": "คลังควบคุมความชื้น B", "Annex Building": "อาคารเสริม",
  "Receiving Dock": "จุดรับสินค้า", "QA Hold": "พื้นที่รอตรวจ", "Dispatch Staging": "จุดพักรอส่ง",
  "Rack R01 · Rice & Grains": "แร็ค R01 · กล่องเบเกอรี่", "Rack R02 · Sauces": "แร็ค R02 · กล่องซอส",
  "Rack R03 · Pastes & Condiments": "แร็ค R03 · กล่องเครื่องแกง", "Rack R04 · Noodles": "แร็ค R04 · กล่องบะหมี่",
  "Rack R05 · Beverages": "แร็ค R05 · กล่องเครื่องดื่ม", "Rack R06 · Snacks & Canned": "แร็ค R06 · กล่องขนม",
  "Overflow Bay": "พื้นที่สำรอง", "Pick Face North": "จุดหยิบทิศเหนือ", "Pick Face South": "จุดหยิบทิศใต้",
  "Chilled Rack C01": "แร็ค C01 กันชื้น", "Chilled Rack C02": "แร็ค C02 กันชื้น", "Chilled Staging": "จุดพักกันชื้น",
  "Annex Bulk Store": "พื้นที่กองรวม", "Annex Returns Lane": "ช่องสินค้าคืน", "Annex Upper Reserve": "พื้นที่สำรองชั้นบน",
  "Harbor Fresh Grocers": "บริษัท อ่าวไทยเฟรช จำกัด", "Bluebay Supermarkets": "บริษัท ฟ้าใสซูเปอร์มาร์เก็ต จำกัด",
  "Northfield Restaurant Supply": "บริษัท ครัวเหนือซัพพลาย จำกัด", "Golden Spoon Catering": "บริษัท ช้อนทองเคเทอริ่ง จำกัด",
  "Sunrise Mini Marts": "บริษัท อรุณมินิมาร์ท จำกัด", "Riverside Hotel Group": "บริษัท ริมน้ำโฮเทล จำกัด",
  "Mia Turner": "มยุรี ทองสุข", "Arthit Wongsa": "อาทิตย์ วงษา", "Daniel Price": "ดนัย ประเสริฐ",
  "Kanya Rattanakul": "กัญญา รัตนกุล", "Leo Martins": "วีระ มั่นคง", "Nida Chaiyaporn": "นิดา ไชยพร",
  Warehouse: "คลังสินค้า", Dispatch: "จัดส่ง", "Quality Assurance": "ตรวจคุณภาพ", "Cold Chain": "งานกันชื้น", Office: "สำนักงาน",
  "Warehouse Manager": "ผู้จัดการคลัง", "Shift Supervisor": "หัวหน้ากะ", "Forklift Operator": "พนักงานขับรถยก",
  Picker: "พนักงานจัดสินค้า", "Inventory Controller": "เจ้าหน้าที่สต็อก", "Dispatch Coordinator": "ประสานงานจัดส่ง",
  Driver: "พนักงานขับรถ", "QA Inspector": "เจ้าหน้าที่ตรวจคุณภาพ", "Cold Store Operator": "พนักงานคลังกันชื้น",
  "HR Officer": "เจ้าหน้าที่บุคคล", Accountant: "เจ้าหน้าที่บัญชี",
  "Anan Srisuk": "อนันต์ ศรีสุข", "Pimchanok Boonmee": "พิมพ์ชนก บุญมี", "Somchai Kaewmanee": "สมชาย แก้วมณี",
  "Wichai Thongdee": "วิชัย ทองดี", "Nattaya Chaiwong": "ณัฐยา ไชยวงศ์", "Kittipong Saengthong": "กิตติพงษ์ แสงทอง",
  "Siriporn Jaidee": "ศิริพร ใจดี", "Thanakorn Phromma": "ธนากร พรหมมา", "Ratchanee Inthasorn": "รัชนี อินทสร",
  "Prasert Wongsakul": "ประเสริฐ วงศ์สกุล", "Duangjai Somboon": "ดวงใจ สมบูรณ์", "Chaiwat Rungruang": "ชัยวัฒน์ รุ่งเรือง",
  "Supachai Meesuk": "ศุภชัย มีสุข", "Orawan Klinhom": "อรวรรณ กลิ่นหอม", "Jirawat Nakprasit": "จิรวัฒน์ นาคประสิทธิ์",
  "Kanokwan Sukjai": "กนกวรรณ สุขใจ", "Teerapat Chanthra": "ธีรภัทร จันทรา", "Malee Phongsri": "มาลี พงษ์ศรี",
  "Sutthida Rattana": "สุทธิดา รัตนะ", "Narong Prasertsak": "ณรงค์ ประเสริฐศักดิ์", "Areeya Thammasak": "อารียา ธรรมศักดิ์",
  "Boonsong Kaewkla": "บุญส่ง แก้วกล้า", "Natthapong Srisawat": "ณัฐพงษ์ ศรีสวัสดิ์", "Wipa Chantarasorn": "วิภา จันทรสร",
  "Thana Kaewdee": "ธนา แก้วดี",
  "New Year's Day": "วันขึ้นปีใหม่", "Makha Bucha Day": "วันมาฆบูชา", "Chakri Day": "วันจักรี", Songkran: "วันสงกรานต์",
  "Labour Day": "วันแรงงาน", "Coronation Day": "วันฉัตรมงคล", "Visakha Bucha (substitute)": "ชดเชยวันวิสาขบูชา",
  "Queen's Birthday": "วันเฉลิมพระชนมพรรษาพระราชินี", "King's Birthday": "วันเฉลิมพระชนมพรรษา", "Asanha Bucha Day": "วันอาสาฬหบูชา",
  "Mother's Day": "วันแม่แห่งชาติ", "Memorial Day": "วันนวมินทรมหาราช", "Chulalongkorn Day": "วันปิยมหาราช",
  "Father's Day": "วันพ่อแห่งชาติ", "Constitution Day": "วันรัฐธรรมนูญ", "New Year's Eve": "วันสิ้นปี",
  "Family trip to Chiang Mai": "พาครอบครัวไปเชียงใหม่", "Doctor's appointment": "พบแพทย์ตามนัด",
  "Bank and visa appointment": "ทำธุระที่ธนาคาร", "Visiting family upcountry": "กลับบ้านต่างจังหวัด",
};

const THAI = new Map([
  ...Object.entries(WORDS),
  ...PRODUCTS.flatMap(([sku, thaiSku, name, thaiName]) => [
    [sku, thaiSku],
    [name, thaiName],
  ]),
]);

/** Swaps every known English string inside the given tables, in place. */
export function toThai(...tables) {
  const walk = (node) => {
    for (const [key, value] of Object.entries(node))
      if (typeof value === "string") node[key] = THAI.get(value) ?? value;
      else if (value && typeof value === "object") walk(value);
  };
  tables.forEach(walk);
}
