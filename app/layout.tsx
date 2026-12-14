import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono, Source_Serif_4 } from 'next/font/google';
import './globals.css';

// UI sans, a book serif for headings and replies, a mono for code. All cover Cyrillic.
const sans = Inter({ subsets: ['latin', 'cyrillic'], variable: '--font-sans', display: 'swap' });
const serif = Source_Serif_4({
  subsets: ['latin', 'cyrillic'],
  variable: '--font-serif',
  display: 'swap',
  axes: ['opsz'],
});
const mono = JetBrains_Mono({ subsets: ['latin', 'cyrillic'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'Web-LLM',
  description:
    'Web-LLM is a fast, private web interface for the language models running on your own machine via Ollama.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FAF9F5' },
    { media: '(prefers-color-scheme: dark)', color: '#262624' },
  ],
};

const FONT_SIZES = { sm: '15px', default: '16px', lg: '17px', xl: '19px' };

const THEME_SCRIPT = `
(function () {
  var root = document.documentElement;
  try {
    var raw = localStorage.getItem('web-llm:settings:v1');
    var settings = raw ? JSON.parse(raw) || {} : {};
    var theme = settings.theme;
    if (theme !== 'light' && theme !== 'dark') {
      theme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    // colorScheme is owned by React (inline style on <html>); only the class
    // is toggled here so hydration patches it instead of clobbering it.
    root.classList.toggle('dark', theme === 'dark');
    var sizes = ${JSON.stringify(FONT_SIZES)};
    root.style.setProperty('--chat-font-size', sizes[settings.fontSize] || sizes.default);
    root.dataset.density = settings.density === 'compact' ? 'compact' : 'comfortable';
  } catch (e) {
    root.classList.add('dark');
  }
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`h-full ${sans.variable} ${serif.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="h-full overflow-hidden font-sans">{children}</body>
    </html>
  );
}
