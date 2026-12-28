import {
  Noto_Sans_Khmer,
  Noto_Sans_Lao,
  Noto_Sans_Myanmar,
} from "next/font/google";
import { FloorLanguageProvider } from "@/i18n/FloorLanguage";
import {
  RouteMessages,
  type RouteMessagesLayoutProps,
} from "@/i18n/RouteMessages";

/*
 * Letters for the floor languages. A browser loads one only when a page shows
 * text in it, so a phone in Thai or English loads none of them.
 */
const lao = Noto_Sans_Lao({
  subsets: ["lao"],
  variable: "--font-noto-sans-lao",
  display: "swap",
  preload: false,
});
const myanmar = Noto_Sans_Myanmar({
  subsets: ["myanmar"],
  variable: "--font-noto-sans-myanmar",
  display: "swap",
  preload: false,
});
const khmer = Noto_Sans_Khmer({
  subsets: ["khmer"],
  variable: "--font-noto-sans-khmer",
  display: "swap",
  preload: false,
});
const FONTS = [lao, myanmar, khmer].map(({ variable }) => variable).join(" ");

export default function StorageMapLayout({
  children,
  params,
}: RouteMessagesLayoutProps) {
  return (
    <RouteMessages scope="(desktop)/storage-map" params={params}>
      <FloorLanguageProvider fonts={FONTS}>{children}</FloorLanguageProvider>
    </RouteMessages>
  );
}
