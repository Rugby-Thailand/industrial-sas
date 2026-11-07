import { useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { ProductScreen } from "@/features/finishedGoods/ProductScreen";
import { PackingScreen } from "@/features/finishedGoods/PackingScreen";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { Link, usePathname } from "./stubs";
import en from "../../../../messages/en.json";
import th from "../../../../messages/th.json";
import "../../../../src/app/globals.css";
trackAppHistory();
function App() {
  const path = usePathname(),
    locale = path.split("/")[1] === "th" ? "th" : "en";
  useLayoutEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.classList.toggle("dark", locale === "en");
  }, [locale]);
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "th" ? th : en}
      timeZone="Asia/Bangkok"
    >
      <NavigationGuardProvider>
        <main className="p-4">
          {path.endsWith("/finished-goods/new") ? (
            <ProductScreen />
          ) : path.endsWith("/packing") ? (
            <PackingScreen productId={path.split("/").at(-2)!} />
          ) : (
            <>
              <h1>Fixture catalogue origin</h1>
              <Link href={`/${locale}/finished-goods/new`}>
                Open product editor
              </Link>
            </>
          )}
        </main>
      </NavigationGuardProvider>
    </NextIntlClientProvider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
