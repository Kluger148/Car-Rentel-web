import { useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { auth } from '../lib/api';
import { AskChatProvider } from '../lib/askChat';
import { AskPanel } from './AskPanel';
import { LoginPage } from '../routes/LoginPage';
import { UserMenu } from './UserMenu';
import { CalendarIcon, HeartIcon, MoonIcon, SearchIcon, SparklesIcon, SunIcon, VanIcon } from './icons';

type Theme = 'light' | 'dark';

function readStoredTheme(): Theme | null {
  try {
    const v = localStorage.getItem('theme');
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

function useTheme() {
  const [theme, setTheme] = useState<Theme | null>(() => readStoredTheme());

  useEffect(() => {
    const root = document.documentElement;
    if (theme) root.setAttribute('data-theme', theme);
    else root.removeAttribute('data-theme');
    try {
      if (theme) localStorage.setItem('theme', theme);
    } catch {
      // Private mode or blocked storage: the toggle still works for this session.
    }
  }, [theme]);

  const toggle = () => {
    const current = theme ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    setTheme(current === 'dark' ? 'light' : 'dark');
  };

  return { theme, toggle };
}

export function useSession() {
  return useSyncExternalStore(auth.subscribe, () => auth.session);
}

/** The main pages. Rendered twice: in the top bar, and as a bottom tab bar on phones. */
function NavLinks({ pathname }: { pathname: string }) {
  return (
    <>
      <Link to="/" data-active={pathname === '/' || pathname.startsWith('/search')}>
        <SearchIcon size={15} />
        <span>Searches</span>
      </Link>
      <Link to="/favourites" data-active={pathname.startsWith('/favourites')}>
        <HeartIcon size={15} />
        <span>Favorites</span>
      </Link>
      <Link to="/runs" data-active={pathname.startsWith('/runs')}>
        <CalendarIcon size={15} />
        <span>Scan history</span>
      </Link>
      <Link to="/ask" data-active={pathname.startsWith('/ask')}>
        <SparklesIcon size={15} />
        <span>Ask AI</span>
      </Link>
    </>
  );
}

export function Layout() {
  const { theme, toggle } = useTheme();
  const session = useSession();
  const queryClient = useQueryClient();
  const router = useRouter();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const href = useRouterState({ select: (s) => s.location.href });
  const redirectParam = useRouterState({ select: (s) => (s.location.search as { redirect?: string }).redirect });

  // Keep the address bar in step with whether anyone is signed in: signing out moves the URL to
  // /login (and remembers where to return), and signing back in returns there. Only an internal
  // path is trusted as a return target, so the redirect cannot point the app off-site.
  const onLogin = pathname === '/login';
  const returnTo = redirectParam && redirectParam.startsWith('/') && !redirectParam.startsWith('//') && !redirectParam.startsWith('/login') ? redirectParam : '/';
  useEffect(() => {
    if (!session && !onLogin) {
      void navigate({ to: '/login', search: { redirect: href }, replace: true });
    } else if (session && onLogin) {
      router.history.replace(returnTo);
    }
  }, [session, onLogin, href, returnTo, navigate, router]);

  const themeButton = (
    <button
      type="button"
      className="theme-toggle"
      onClick={toggle}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
    >
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </button>
  );

  // Signed out: the sign-in form, whatever the URL (the effect above moves the URL to /login).
  if (!session) return <LoginPage />;
  // Signed in but still on /login: the effect is about to send us back; render nothing meanwhile.
  if (onLogin) return null;

  const signOut = () => {
    auth.set(null);
    queryClient.clear();
  };

  return (
    <AskChatProvider>
      <div className="shell">
        <header className="topbar">
          <div className="container topbar__inner">
            <Link to="/" className="brand">
              <span className="brand__mark">
                <VanIcon size={17} />
              </span>
              <span className="brand__name">
                Van<span>Scan</span>
              </span>
            </Link>
            <nav className="topnav" aria-label="Main">
              <NavLinks pathname={pathname} />
            </nav>
            <div className="topbar__meta">
              <UserMenu
                user={session.user}
                active={pathname.startsWith('/profile') || pathname.startsWith('/account')}
                onSignOut={signOut}
              />
            </div>
            {themeButton}
          </div>
        </header>

        <main className="main">
          <Outlet />
        </main>

        <footer className="footer">
          <div className="container">
            Car-hire quotes from Skyscanner, Priceline and KAYAK for complete long-term rentals, collected on each scan. Quotes are not
            reservations: review price, mileage and conditions on the booking site before presenting a deal to a customer.
          </div>
        </footer>

        {/* Phones only (CSS). Outside the header: its backdrop-filter would pin a fixed child to the header. */}
        <nav className="tabbar" aria-label="Main">
          <NavLinks pathname={pathname} />
        </nav>

        <AskPanel />
      </div>
    </AskChatProvider>
  );
}
