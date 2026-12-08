import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import { resolveEnv, type EnvKey, type ResolvedEnv } from '../../config/env';
import { test, expect } from '../../fixtures/testFixtures';
import { BranchModal } from '../../pages/BranchModal';
import { LoginPage } from '../../pages/LoginPage';
import {
  clearAuthState,
  ensureAuthenticatedSession,
  saveAuthState,
} from '../../utils/authSession';
import { CaptchaBlockedError } from '../../utils/cookieSetup';

interface MockOutlet {
  rid: string;
  name: string;
  outletId: string;
  location: string;
}

interface MockServerState {
  loginRequests: number;
  selectedOutlets: string[];
  cookiesReceivedOnLogin: string[];
}

async function withMockMioSalonServer(
  options: {
    multiBranchAutoOpen: boolean;
    outlets: MockOutlet[];
    requireCaptcha?: boolean;
  },
  fn: (baseUrl: string, state: MockServerState) => Promise<void>
): Promise<void> {
  const state: MockServerState = {
    loginRequests: 0,
    selectedOutlets: [],
    cookiesReceivedOnLogin: [],
  };

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (reqUrl.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <!doctype html>
        <html>
          <body>
            <header class="site-header">
              <nav><a href="/login">Login</a></nav>
            </header>
            <main><h1>MioSalon Home</h1></main>
          </body>
        </html>
      `);
      return;
    }

    if (reqUrl.pathname === '/login') {
      state.cookiesReceivedOnLogin.push(req.headers.cookie ?? '');
      const captchaBlock = options.requireCaptcha
        ? `<div id="completeCaptcha"><iframe title="reCAPTCHA" src="about:blank"></iframe></div>
           <div id="captchaErrormsg">Invalid Captcha</div>`
        : `<div id="completeCaptcha" style="display: none;"></div>
           <div id="captchaErrormsg" class="row displayNone" style="display: none;"></div>`;

      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <!doctype html>
        <html>
          <head><title>MioSalon Login</title></head>
          <body>
            <main>
              <h2>Login to your account</h2>
              <form id="loginFormId">
                <input type="text" id="username" name="email" placeholder="Enter Email address" />
                <input type="password" id="password" name="password" placeholder="Enter Password" />
                ${captchaBlock}
                <button type="button" id="login">Login</button>
                <label>Forget Password? <a href="/de/reset/fp">Reset</a></label>
              </form>
            </main>
            <script>
              document.getElementById('login').addEventListener('click', function () {
                fetch('/api/login', { method: 'POST' })
                  .then(function (r) { return r.json(); })
                  .then(function () {
                    window.location.href = '/product/feature/appointment';
                  });
              });
            </script>
          </body>
        </html>
      `);
      return;
    }

    if (reqUrl.pathname === '/api/login' && req.method === 'POST') {
      state.loginRequests += 1;
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': 'ci_session=mock-session-token; Path=/',
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (reqUrl.pathname === '/product/feature/appointment') {
      const cookieHeader = req.headers.cookie ?? '';
      if (!cookieHeader.includes('ci_session=mock-session-token')) {
        res.writeHead(302, { Location: '/login' });
        res.end();
        return;
      }

      const defaultOutlet = options.outlets[0];
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <!doctype html>
        <html>
          <head>
            <title>MioSalon Appointment</title>
            <style>
              .hidden { display: none !important; }
              #choosebranch { display: ${options.multiBranchAutoOpen ? 'block' : 'none'}; }
              #choosebranch.is-open { display: block; }
            </style>
          </head>
          <body>
            <header>
              <button id="dd-user-menu" type="button">User</button>
              <div id="user-dropdown" class="hidden">
                <div class="mio__branch-blk">
                  <div class="mio__branch-name"><span>${defaultOutlet.name}</span></div>
                  <div class="mio__outletId-label"><span>Outlet ID : </span>${defaultOutlet.outletId}</div>
                  <a href="javascript:void(0)" data-target="#choosebranch" class="mio__cb-label">change branch</a>
                </div>
              </div>
            </header>

            <section id="calendar-view">
              <input id="calendardate" type="text" value="04 Dec, 2026" />
              <table>
                <thead>
                  <tr>
                    <th class="fc-resource-cell">Rita</th>
                    <th class="fc-resource-cell">John</th>
                    <th class="fc-resource-cell">Merlin</th>
                  </tr>
                </thead>
              </table>
            </section>

            <div class="modal fixed-modal fade" id="choosebranch" role="dialog">
              <div class="modal-header branch-header">
                <h4 class="modal-title text-center">Choose a branch</h4>
              </div>
              <div class="modal-body">
                <form class="search-branch">
                  <input type="text" id="search-branch" placeholder="Search by Branch or Location" />
                </form>
                <ul class="choose_br_blk" id="branch-list"></ul>
                <div class="search-help-icon text-center hidden" id="empty-state">
                  <h3 class="ft-bold">Oh! There's not much left</h3>
                  <p>We can't find anything related to your search.</p>
                </div>
              </div>
            </div>

            <script>
              var stores = ${JSON.stringify(options.outlets)};
              var list = document.getElementById('branch-list');
              var emptyState = document.getElementById('empty-state');
              var modal = document.getElementById('choosebranch');
              var searchInput = document.getElementById('search-branch');
              var dropdown = document.getElementById('user-dropdown');

              function renderStores(query) {
                var q = (query || '').trim().toLowerCase();
                var filtered = stores.filter(function (s) {
                  return !q ||
                    s.name.toLowerCase().includes(q) ||
                    s.outletId.toLowerCase().includes(q) ||
                    s.location.toLowerCase().includes(q);
                });
                list.innerHTML = '';
                if (filtered.length === 0) {
                  emptyState.classList.remove('hidden');
                  return;
                }
                emptyState.classList.add('hidden');
                filtered.forEach(function (s) {
                  var li = document.createElement('li');
                  li.innerHTML =
                    '<a href="javascript:void(0)">' +
                      '<div class="st_details">' +
                        '<p class="st_name">' + s.name + '</p>' +
                        '<p class="st_name_outletId-label"><span class="semibold">Outlet ID : </span>' + s.outletId + '</p>' +
                        (s.location ? '<p>' + s.location + '</p>' : '') +
                      '</div>' +
                    '</a>';
                  li.addEventListener('click', function () {
                    fetch('/api/selectstore?rid=' + encodeURIComponent(s.outletId), { method: 'POST' })
                      .then(function () {
                        modal.classList.remove('is-open');
                        modal.style.display = 'none';
                      });
                  });
                  list.appendChild(li);
                });
              }

              renderStores('');
              searchInput.addEventListener('input', function (e) {
                renderStores(e.target.value);
              });

              document.getElementById('dd-user-menu').addEventListener('click', function () {
                dropdown.classList.toggle('hidden');
              });

              document.querySelector('.mio__cb-label').addEventListener('click', function () {
                dropdown.classList.add('hidden');
                modal.classList.add('is-open');
                modal.style.display = 'block';
              });
            </script>
          </body>
        </html>
      `);
      return;
    }

    if (reqUrl.pathname === '/api/selectstore' && req.method === 'POST') {
      state.selectedOutlets.push(reqUrl.searchParams.get('rid') ?? '');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  try {
    await fn(`http://127.0.0.1:${port}`, state);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

function buildLocalEnv(envKey: EnvKey, baseUrl: string): ResolvedEnv {
  const base = resolveEnv(envKey);
  return {
    ...base,
    baseUrl,
    loginUrl: `${baseUrl}/login`,
    appointmentUrl: `${baseUrl}/product/feature/appointment`,
    reportsUrl: `${baseUrl}/product/feature/reports/appointment_and_sales`,
    cookies: base.cookies.map((c) => ({
      ...c,
      domain: '127.0.0.1',
      secure: false,
    })),
  };
}

test.describe('@stage2 Stage 2: LoginPage, BranchModal & AuthSession Contract', () => {
  test('[Stage2][TS_01] verifies headerLogin fallback, controls visibility, login redirect, and CAPTCHA guard', async ({
    page,
  }) => {
    const outlets: MockOutlet[] = [
      { rid: '1', name: 'SVP Salon', outletId: '780655', location: 'vppp, Chennai' },
    ];

    await withMockMioSalonServer({ multiBranchAutoOpen: true, outlets }, async (baseUrl, state) => {
      const localEnv = buildLocalEnv('qa', baseUrl);
      const loginPage = new LoginPage(page, localEnv);

      await loginPage.goto();
      await expect(page).toHaveURL(/\/login$/i);
      await loginPage.verifyControlsVisible();

      await loginPage.goto({ viaHomeHeader: false });
      await loginPage.login({ viaHomeHeader: true });

      expect(state.loginRequests).toBe(1);
      expect(state.cookiesReceivedOnLogin[0]).toContain('scp=1');
      await expect(page).toHaveURL(/\/product\/feature\/appointment/i);
    });

    await withMockMioSalonServer(
      { multiBranchAutoOpen: true, outlets, requireCaptcha: true },
      async (baseUrl) => {
        const localEnv = buildLocalEnv('qa', baseUrl);
        const loginPage = new LoginPage(page, localEnv);
        await expect(loginPage.goto()).rejects.toBeInstanceOf(CaptchaBlockedError);
      }
    );
  });

  test('[Stage2][TS_02] handles multi-branch auto-open modal, search filter, empty state, and Outlet ID selection across QA/Prod', async ({
    page,
  }) => {
    const prodOutlets: MockOutlet[] = [
      { rid: '10', name: 'SVP Salon', outletId: '774739', location: 'vppp, Chennai' },
      { rid: '11', name: 'SVP Salon Premium', outletId: '348659', location: 'Guindy, Chennai' },
      { rid: '12', name: 'Consent', outletId: '617181', location: 'kb, Chennai' },
    ];

    await withMockMioSalonServer(
      { multiBranchAutoOpen: true, outlets: prodOutlets },
      async (baseUrl, state) => {
        const localEnv = buildLocalEnv('prod', baseUrl);
        const loginPage = new LoginPage(page, localEnv);
        const branchModal = new BranchModal(page, localEnv);

        await loginPage.goto();
        await loginPage.login();

        const landing = await branchModal.waitForPostLoginLanding();
        expect(landing.autoOpened).toBe(true);

        await branchModal.search('SVP Salon');
        const filtered = await branchModal.getVisibleCards();
        expect(filtered.map((c) => c.name)).toEqual(['SVP Salon', 'SVP Salon Premium']);

        await branchModal.search('Guindy');
        const byLocation = await branchModal.getVisibleCards();
        expect(byLocation.map((c) => c.outletId)).toEqual(['348659']);

        await branchModal.search('NonExistentBranch999');
        await branchModal.verifyEmptyState();

        await branchModal.clearSearch();
        const staffColumns = await branchModal.selectBranchByOutletId(localEnv.outletId);

        expect(state.selectedOutlets).toEqual(['774739']);
        expect(staffColumns).toEqual(['Rita', 'John', 'Merlin']);
        await expect(branchModal.modal).toBeHidden();
      }
    );
  });

  test('[Stage2][AuthSession] handles single-branch auto-selection (Dev) and reuses saved storageState without re-logging in', async ({
    browser,
    page,
  }, testInfo) => {
    const devOutlets: MockOutlet[] = [
      { rid: '1', name: 'svpsmockautomation', outletId: '780655', location: '' },
    ];

    await withMockMioSalonServer(
      { multiBranchAutoOpen: false, outlets: devOutlets },
      async (baseUrl, state) => {
        const localEnv = buildLocalEnv('dev', baseUrl);
        const authPath = testInfo.outputPath('auth-state-dev.json');
        clearAuthState('dev', authPath);

        const firstSession = await ensureAuthenticatedSession(page, localEnv, {
          authStatePath: authPath,
        });
        expect(firstSession.reusedSession).toBe(false);
        expect(firstSession.staffColumns).toEqual(['Rita', 'John', 'Merlin']);
        expect(state.loginRequests).toBe(1);
        expect(fs.existsSync(authPath)).toBe(true);

        const branchModal = new BranchModal(page, localEnv);
        await branchModal.ensureOpen();
        await branchModal.search('svpsmockautomation');
        expect((await branchModal.getVisibleCards()).length).toBe(1);
        await branchModal.search('NonExistentBranch999');
        await branchModal.verifyEmptyState();
        await branchModal.clearSearch();
        await branchModal.selectBranchByOutletId(localEnv.outletId);
        await saveAuthState(page.context(), 'dev', authPath);

        const secondContext = await browser.newContext();
        const secondPage = await secondContext.newPage();
        try {
          const reusedSession = await ensureAuthenticatedSession(secondPage, localEnv, {
            authStatePath: authPath,
          });
          expect(reusedSession.reusedSession).toBe(true);
          expect(reusedSession.staffColumns).toEqual(['Rita', 'John', 'Merlin']);
          expect(state.loginRequests).toBe(1);
        } finally {
          await secondContext.close();
        }
      }
    );
  });
});
