const button = (page, name) => page.getByRole("button", { name }).first();
const search = (page) => page.getByRole("textbox", { name: "ค้นหาจุดจัดเก็บ" });
const building = (page) =>
  page.getByRole("link", { name: /คลังสินค้า A/u }).first();

export const locations = {
  title: "จุดจัดเก็บ",
  shape: "tall",
  tasks: {
    find: {
      title: "หาตำแหน่งและดูว่ามีอะไรอยู่",
      start: "/master-data/storage-layouts/locations",
      ready: (page) => search(page).waitFor(),
      async run(d, page) {
        await d.step("พิมพ์ชื่อหรือรหัสตำแหน่ง");
        await d.enter(search(page), "R04");
        const place = page.getByRole("row", { name: /แร็ค R04/u });
        await d.step("ดูจำนวนที่จัดเก็บและที่จองไว้");
        await d.show(place.getByText(/^จัดเก็บ \d+ หน่วย/u));
        await d.step("กด “ตำแหน่งย่อย / การจัดเก็บ” เพื่อดูทีละช่อง");
        await d.tap(place.getByText("ตำแหน่งย่อย / การจัดเก็บ"));
        await d.wait(900);
        const jobs = place.getByRole("region", {
          name: "สินค้าสำเร็จรูปจากใบงานที่สแกน",
        });
        await jobs.getByRole("listitem").first().waitFor();
        await d.show(jobs);
        await d.done("เลื่อนลง จะเห็นใบ Job ที่เก็บอยู่ตรงนี้");
      },
    },
    map: {
      title: "ดูอาคารแบบ 3 มิติ",
      start: "/master-data/storage-layouts",
      ready: (page) => building(page).waitFor(),
      async run(d, page) {
        await d.step("เลือกอาคาร");
        await d.tap(building(page));
        await d.step("กด “3D”");
        await d.tap(button(page, "มุมมอง 3D"));
        const map = page.getByRole("region", { name: "แผนผังชั้นแบบโต้ตอบ" });
        await map.evaluate((node) =>
          node.scrollIntoView({ block: "center", behavior: "smooth" }),
        );
        await d.wait(1500);
        await d.step("แตะแร็คที่ต้องการ");
        await d.tap(button(page, /^เลือกจุดจัดเก็บ แร็ค R06/u));
        await d.wait(1200);
        await d.done("เห็นข้อมูลและสินค้าในแร็คนั้น");
      },
    },
  },
};
