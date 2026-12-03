import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Hosts Hub",
  robots: { index: false, follow: false },
  description: "统一维护、发布和备份 hosts",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
