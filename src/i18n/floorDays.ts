import type { FloorLanguage } from "../../convex/model/stock/languages";

type DayNames = {
  /** From Sunday on. */
  readonly weekdays: readonly string[];
  readonly months: readonly string[];
};

/** Phones do not carry the names of these days themselves: Chrome writes them
    in Thai. They are the short names of the Unicode language data. */
export const FLOOR_DAYS: Readonly<Record<FloorLanguage, DayNames>> = {
  lo: {
    weekdays: ["ອາທິດ", "ຈັນ", "ອັງຄານ", "ພຸດ", "ພະຫັດ", "ສຸກ", "ເສົາ"],
    months: [
      "ມ.ກ.",
      "ກ.ພ.",
      "ມ.ນ.",
      "ມ.ສ.",
      "ພ.ພ.",
      "ມິ.ຖ.",
      "ກ.ລ.",
      "ສ.ຫ.",
      "ກ.ຍ.",
      "ຕ.ລ.",
      "ພ.ຈ.",
      "ທ.ວ.",
    ],
  },
  my: {
    weekdays: [
      "တနင်္ဂနွေ",
      "တနင်္လာ",
      "အင်္ဂါ",
      "ဗုဒ္ဓဟူး",
      "ကြာသပတေး",
      "သောကြာ",
      "စနေ",
    ],
    months: [
      "ဇန်",
      "ဖေ",
      "မတ်",
      "ဧ",
      "မေ",
      "ဇွန်",
      "ဇူ",
      "ဩ",
      "စက်",
      "အောက်",
      "နို",
      "ဒီ",
    ],
  },
  km: {
    weekdays: ["អាទិត្យ", "ចន្ទ", "អង្គារ", "ពុធ", "ព្រហ", "សុក្រ", "សៅរ៍"],
    months: [
      "មករា",
      "កុម្ភៈ",
      "មីនា",
      "មេសា",
      "ឧសភា",
      "មិថុនា",
      "កក្កដា",
      "សីហា",
      "កញ្ញា",
      "តុលា",
      "វិច្ឆិកា",
      "ធ្នូ",
    ],
  },
};
