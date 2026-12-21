import './globals.css';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Twiggy Genie — AI Food Ordering',
  description: 'Swiggy-inspired AI food ordering assistant with deterministic guardrails and live tracking',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <script src="https://cdn.tailwindcss.com"></script>
      </head>
      <body className="bg-gray-50 text-gray-900 antialiased min-h-screen">
        {children}
      </body>
    </html>
  );
}
