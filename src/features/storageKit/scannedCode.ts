/** The printed labels hold the kind before the code. */
const LABEL = /^ISAS:(?:LOCATION|PALLET):1:/i;
export const clearCode = (text: string) => text.trim().replace(LABEL, "");

/**
 * A hand scanner presses the keys of an English keyboard. With the Thai layout
 * on, "F1-L1-1" arrives as "โๅขศๅขๅ". This reads it back, key by key.
 */
const ENGLISH =
  "`1234567890-=qwertyuiop[]\\asdfghjkl;'zxcvbnm,./" +
  '~!@#$%^&*()_+QWERTYUIOP{}|ASDFGHJKL:"ZXCVBNM<>?';
const THAI =
  "_ๅ/-ภถุึคตจขชๆไำพะัีรนยบลฃฟหกดเ้่าสวงผปแอิืทมใฝ" +
  '%+๑๒๓๔ู฿๕๖๗๘๙๐"ฎฑธํ๊ณฯญฐ,ฅฤฆฏโฌ็๋ษศซ.()ฉฮฺ์?ฒฬฦ';
const KEYS = new Map([...THAI].map((letter, i) => [letter, ENGLISH[i]!]));

/** The same text when no letter of it is Thai. */
export const fromThaiKeys = (text: string) =>
  /[฀-๿]/.test(text)
    ? [...text].map((letter) => KEYS.get(letter) ?? letter).join("")
    : text;
