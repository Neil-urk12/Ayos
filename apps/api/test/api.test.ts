import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { reports } from '../src/db/schema';
import { JPEG, newReport, setup } from './helpers';

type Setup = Awaited<ReturnType<typeof setup>>;
let t: Setup;

beforeEach(async () => {
  t = await setup();
});

const labels = { day: 'Dec 11', dayTime: 'Dec 11, 10:00 AM' };

describe('accounts', () => {
  it('signs up, signs in, and reads the profile', async () => {
    const { token, uid } = await t.account('ana@example.com');
    const me = await t.call('GET', '/auth/me', undefined, token);
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ uid, email: 'ana@example.com', isAnonymous: false });
    expect(me.body.profile).toMatchObject({ fullName: 'ana', lgu: 'Cebu City', role: 'resident' });
  });

  it('refuses a duplicate email, a weak password and a wrong password', async () => {
    await t.account('ana@example.com');
    const dup = await t.call('POST', '/auth/signup', {
      email: 'ANA@example.com',
      password: 'long enough',
      fullName: 'Ana',
      lgu: 'Cebu',
    });
    expect(dup.body.error.code).toBe('auth/email-already-in-use');
    const weak = await t.call('POST', '/auth/signup', {
      email: 'b@example.com',
      password: 'short',
      fullName: 'B',
      lgu: 'Cebu',
    });
    expect(weak.body.error.code).toBe('auth/weak-password');
    const wrong = await t.call('POST', '/auth/login', {
      email: 'ana@example.com',
      password: 'nope nope',
    });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('auth/invalid-credential');
  });

  it('signs out: the token stops working', async () => {
    const { token } = await t.account('ana@example.com');
    expect((await t.call('POST', '/auth/logout', undefined, token)).status).toBe(204);
    expect((await t.call('GET', '/auth/me', undefined, token)).status).toBe(401);
  });

  it('resets a password with the emailed token', async () => {
    const send = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', send);
    t = await setup({
      RESEND_API_KEY: 'k',
      EMAIL_FROM: 'AYOS <a@b.c>',
      PUBLIC_API_URL: 'https://api.test',
    });
    const { token } = await t.account('ana@example.com');
    expect(
      (await t.call('POST', '/auth/password-reset', { email: 'ana@example.com' })).status,
    ).toBe(204);
    await t.settle();
    const body = JSON.parse(send.mock.calls[0][1].body as string) as { text: string };
    const resetToken = decodeURIComponent(/token=([^\s]+)/.exec(body.text)![1]);
    const reset = await t.call('POST', '/auth/reset-password', {
      token: resetToken,
      password: 'brand new pass',
    });
    expect(reset.status).toBe(204);
    // Old sessions are signed out; the new password works, the link only once.
    expect((await t.call('GET', '/auth/me', undefined, token)).status).toBe(401);
    expect(
      (
        await t.call('POST', '/auth/login', {
          email: 'ana@example.com',
          password: 'brand new pass',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.call('POST', '/auth/reset-password', {
          token: resetToken,
          password: 'another pass',
        })
      ).status,
    ).toBe(400);
    vi.unstubAllGlobals();
  });

  it('only lets residents change their own name and LGU', async () => {
    const { token } = await t.account('ana@example.com');
    const res = await t.call(
      'PATCH',
      '/me/profile',
      { fullName: 'Ana B', lgu: 'Mandaue', role: 'admin' },
      token,
    );
    expect(res.body).toMatchObject({ fullName: 'Ana B', lgu: 'Mandaue', role: 'resident' });
  });
});

describe('guests', () => {
  it('can browse reports and tips but not file, join or add photos', async () => {
    const guest = (await t.call('POST', '/auth/guest')).body.token as string;
    const ana = await t.account('ana@example.com');
    const report = newReport();
    expect((await t.call('POST', '/reports', report, ana.token)).status).toBe(201);

    expect((await t.call('GET', '/reports/open', undefined, guest)).body).toHaveLength(1);
    expect((await t.call('GET', '/tips', undefined, guest)).status).toBe(200);
    expect((await t.call('POST', '/reports', newReport(), guest)).status).toBe(403);
    expect((await t.call('POST', `/reports/${report.id}/join`, undefined, guest)).status).toBe(403);
    expect(
      (await t.call('POST', `/reports/${report.id}/photos`, { photos: [JPEG] }, guest)).status,
    ).toBe(403);
  });

  it('signed-out visitors cannot read reports', async () => {
    expect((await t.call('GET', '/reports/open')).status).toBe(401);
  });
});

describe('residents and reports', () => {
  it('files a report as received with themselves as the only supporter', async () => {
    const ana = await t.account('ana@example.com');
    const report = newReport();
    const res = await t.call(
      'POST',
      '/reports',
      { ...report, status: 'resolved', reportCount: 9 },
      ana.token,
    );
    expect(res.body).toMatchObject({
      id: report.id,
      reporterId: ana.uid,
      status: 'received',
      reportCount: 1,
      location: report.location,
      map: report.map,
    });
    expect(typeof res.body.createdAt).toBe('number');
    expect((await t.call('GET', '/me/report-ids', undefined, ana.token)).body).toEqual([report.id]);
  });

  it('joins another report once, adding exactly one', async () => {
    const ana = await t.account('ana@example.com');
    const ben = await t.account('ben@example.com');
    const report = newReport();
    await t.call('POST', '/reports', report, ana.token);
    const join = await t.call('POST', `/reports/${report.id}/join`, undefined, ben.token);
    expect(join.body.reportCount).toBe(2);
    expect((await t.call('POST', `/reports/${report.id}/join`, undefined, ben.token)).status).toBe(
      403,
    );
    expect((await t.call('POST', `/reports/${report.id}/join`, undefined, ana.token)).status).toBe(
      403,
    );
  });

  it('cannot join a resolved report', async () => {
    const ana = await t.account('ana@example.com');
    const ben = await t.account('ben@example.com');
    const report = newReport();
    await t.call('POST', '/reports', report, ana.token);
    await t.db.update(reports).set({ status: 'resolved' }).where(eq(reports.id, report.id));
    expect((await t.call('POST', `/reports/${report.id}/join`, undefined, ben.token)).status).toBe(
      403,
    );
  });

  it('confirms an issue once per person', async () => {
    const ana = await t.account('ana@example.com');
    const report = newReport();
    await t.call('POST', '/reports', report, ana.token);
    const first = await t.call(
      'POST',
      `/reports/${report.id}/confirmation`,
      { value: 'fixed' },
      ana.token,
    );
    expect(first.body.confirmFixed).toBe(1);
    expect(
      (
        await t.call(
          'POST',
          `/reports/${report.id}/confirmation`,
          { value: 'still_there' },
          ana.token,
        )
      ).status,
    ).toBe(403);
    expect(
      (await t.call('GET', `/reports/${report.id}/confirmation`, undefined, ana.token)).body,
    ).toEqual({ value: 'fixed' });
  });

  it('only the reporter or a supporter answers a resolved report, and reopening sets the note', async () => {
    const ana = await t.account('ana@example.com');
    const eve = await t.account('eve@example.com');
    const report = newReport();
    await t.call('POST', '/reports', report, ana.token);
    expect(
      (await t.call('POST', `/reports/${report.id}/answer-fix`, { fixed: false }, ana.token))
        .status,
    ).toBe(403);
    await t.db
      .update(reports)
      .set({ status: 'resolved', awaitingConfirmation: true, resolvedOn: 'Dec 11' })
      .where(eq(reports.id, report.id));
    expect(
      (await t.call('POST', `/reports/${report.id}/answer-fix`, { fixed: false }, eve.token))
        .status,
    ).toBe(403);
    const reopened = await t.call(
      'POST',
      `/reports/${report.id}/answer-fix`,
      { fixed: false },
      ana.token,
    );
    expect(reopened.body).toMatchObject({
      status: 'in_progress',
      awaitingConfirmation: false,
      statusNote: 'Reopened after you said it is still broken',
    });
    expect(reopened.body.resolvedOn).toBeUndefined();
  });

  it('residents cannot use staff endpoints', async () => {
    const ana = await t.account('ana@example.com');
    expect((await t.call('GET', '/staff/reports', undefined, ana.token)).status).toBe(403);
    expect(
      (await t.call('PATCH', '/settings/priority', { criticalThreshold: 60 }, ana.token)).status,
    ).toBe(403);
  });
});

describe('photos', () => {
  it('up to 3 per person, once, only as a supporter; JPEG data URIs only', async () => {
    const ana = await t.account('ana@example.com');
    const eve = await t.account('eve@example.com');
    const report = newReport();
    await t.call('POST', '/reports', report, ana.token);
    const path = `/reports/${report.id}/photos`;
    expect(
      (await t.call('POST', path, { photos: [JPEG, JPEG, JPEG, JPEG] }, ana.token)).status,
    ).toBe(400);
    expect(
      (await t.call('POST', path, { photos: ['https://example.com/x.jpg'] }, ana.token)).status,
    ).toBe(400);
    expect((await t.call('POST', path, { photos: [JPEG] }, eve.token)).status).toBe(403);
    expect((await t.call('POST', path, { photos: [JPEG, JPEG] }, ana.token)).status).toBe(204);
    expect((await t.call('POST', path, { photos: [JPEG] }, ana.token)).status).toBe(403);
    const list = await t.call('GET', path, undefined, eve.token);
    expect(list.body.map((p: { id: string }) => p.id)).toEqual([`${ana.uid}_0`, `${ana.uid}_1`]);
  });

  it('only the reporter sets the thumbnail, and it has a size cap', async () => {
    const ana = await t.account('ana@example.com');
    const eve = await t.account('eve@example.com');
    const report = newReport();
    await t.call('POST', '/reports', report, ana.token);
    const path = `/reports/${report.id}/thumbnail`;
    expect((await t.call('PUT', path, { thumbnail: JPEG }, eve.token)).status).toBe(403);
    const huge = `data:image/jpeg;base64,${'A'.repeat(60_001)}`;
    expect((await t.call('PUT', path, { thumbnail: huge }, ana.token)).status).toBe(400);
    expect((await t.call('PUT', path, { thumbnail: JPEG }, ana.token)).status).toBe(204);
  });

  it("compares the reporter's first photo with nearby groups", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const image = JSON.parse(init.body as string).image as string;
        // A tiny fake embedder: the same picture gives the same vector.
        const vector = image.endsWith('B') ? [0, 1] : [1, 0];
        return Response.json({ vector, model: 'test' });
      }),
    );
    t = await setup({ EMBEDDING_URL: 'https://embedder.test' });
    const ana = await t.account('ana@example.com');
    const ben = await t.account('ben@example.com');
    const first = newReport();
    const second = newReport();
    await t.call('POST', '/reports', first, ana.token);
    await t.call('POST', `/reports/${first.id}/photos`, { photos: [JPEG] }, ana.token);
    await t.settle();
    await t.call('POST', '/reports', second, ben.token);
    await t.call('POST', `/reports/${second.id}/photos`, { photos: [JPEG] }, ben.token);
    await t.settle();
    const [row] = await t.db.select().from(reports).where(eq(reports.id, second.id));
    expect(row.imageAnalysis?.status).toBe('done');
    expect(row.imageScores).toEqual({ [first.id]: 1 });
    vi.unstubAllGlobals();
  });
});

describe('staff', () => {
  async function group() {
    const staff = await t.account('staff@lgu.gov.ph', 'staff');
    const ana = await t.account('ana@example.com');
    const ben = await t.account('ben@example.com');
    const cy = await t.account('cy@example.com');
    const [a, b, c] = [newReport(), newReport(), newReport()];
    await t.call('POST', '/reports', a, ana.token);
    await t.call('POST', '/reports', b, ben.token);
    await t.call('POST', '/reports', c, cy.token);
    return { staff: staff.token, a: a.id, b: b.id, c: c.id };
  }

  const metrics = { imageSimilarity: null, distanceMeters: 3, timeGapDays: 0, combinedScore: 0.9 };

  async function counts(ids: string[]) {
    const rows = await t.db.select().from(reports);
    return Object.fromEntries(
      ids.map((id) => {
        const r = rows.find((row) => row.id === id)!;
        return [id, [r.reportCount, r.mergedInto]];
      }),
    );
  }

  it('merging moves the report and its children; unmerging takes back only its own count', async () => {
    const { staff, a, b, c } = await group();
    const merge = (reportId: string, groupId: string) =>
      t.call(
        'POST',
        '/staff/duplicates',
        { reportId, groupId, decision: 'merged', metrics },
        staff,
      );
    expect((await merge(c, b)).status).toBe(200);
    expect(await counts([a, b, c])).toEqual({ [a]: [1, null], [b]: [2, null], [c]: [1, b] });
    expect((await merge(b, a)).status).toBe(200);
    expect(await counts([a, b, c])).toEqual({ [a]: [3, null], [b]: [1, a], [c]: [1, a] });

    expect(
      (await t.call('POST', `/staff/groups/${a}/unmerge`, { reportId: b }, staff)).status,
    ).toBe(200);
    expect(await counts([a, b, c])).toEqual({ [a]: [2, null], [b]: [1, null], [c]: [1, a] });

    // Unmerging the same report twice subtracts its count once.
    expect(
      (await t.call('POST', `/staff/groups/${a}/unmerge`, { reportId: c }, staff)).status,
    ).toBe(200);
    const again = await t.call('POST', `/staff/groups/${a}/unmerge`, { reportId: c }, staff);
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe(`${c} is no longer merged into ${a}.`);
    expect(await counts([a, b, c])).toEqual({ [a]: [1, null], [b]: [1, null], [c]: [1, null] });
  });

  it('refuses to merge into a resolved group', async () => {
    const { staff, a, b } = await group();
    await t.call('POST', `/staff/groups/${a}/status`, { status: 'resolved', labels }, staff);
    const res = await t.call(
      'POST',
      '/staff/duplicates',
      { reportId: b, groupId: a, decision: 'merged', metrics },
      staff,
    );
    expect(res.status).toBe(409);
  });

  it('sets status on every member, and remove/restore puts back status and note', async () => {
    const { staff, a, b } = await group();
    await t.call(
      'POST',
      '/staff/duplicates',
      { reportId: b, groupId: a, decision: 'merged', metrics },
      staff,
    );
    await t.call('POST', `/staff/groups/${a}/update`, { note: 'Crew scheduled' }, staff);
    const resolved = await t.call(
      'POST',
      `/staff/groups/${a}/status`,
      { status: 'resolved', labels },
      staff,
    );
    expect(resolved.body.map((r: { status: string }) => r.status)).toEqual([
      'resolved',
      'resolved',
    ]);
    expect(resolved.body[0]).toMatchObject({
      resolvedOn: 'Dec 11',
      awaitingConfirmation: true,
      verifiedAt: labels.dayTime,
    });

    await t.call('POST', `/staff/groups/${a}/remove`, { reason: 'Not a real pothole' }, staff);
    let rows = await t.db.select().from(reports);
    expect(rows.filter((r) => [a, b].includes(r.id)).map((r) => [r.status, r.statusNote])).toEqual([
      ['removed', 'Not a real pothole'],
      ['removed', 'Not a real pothole'],
    ]);
    await t.call('POST', `/staff/groups/${a}/restore`, undefined, staff);
    rows = await t.db.select().from(reports);
    expect(
      rows.filter((r) => [a, b].includes(r.id)).map((r) => [r.status, r.statusNote, r.preRemoval]),
    ).toEqual([
      ['resolved', 'Crew scheduled', null],
      ['resolved', 'Crew scheduled', null],
    ]);
  });

  it('only admins save settings; the merge keeps fields the page does not send', async () => {
    const staff = await t.account('staff@lgu.gov.ph', 'staff');
    const admin = await t.account('admin@lgu.gov.ph', 'admin');
    expect(
      (await t.call('PATCH', '/settings/priority', { criticalThreshold: 70 }, staff.token)).status,
    ).toBe(403);
    await t.call('PATCH', '/settings/priority', { duplicates: { timeWeight: 0.4 } }, admin.token);
    const saved = await t.call(
      'PATCH',
      '/settings/priority',
      { duplicates: { radiusMeters: 50 } },
      admin.token,
    );
    expect(saved.body).toEqual({ duplicates: { timeWeight: 0.4, radiusMeters: 50 } });
    expect(
      (
        await t.call(
          'PATCH',
          '/settings/priority',
          { duplicates: { radiusMeters: 0 } },
          admin.token,
        )
      ).status,
    ).toBe(400);
  });
});

describe('notifications', () => {
  it('tells reporters and supporters about a status change, not the person who made it', async () => {
    const sent: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.includes('oauth2')) return Response.json({ access_token: 'x', expires_in: 3600 });
        const { message } = JSON.parse(init.body as string);
        sent.push(`${message.token}: ${message.notification.title}`);
        return message.token === 'stale'
          ? new Response(
              '{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}',
              { status: 404 },
            )
          : Response.json({});
      }),
    );
    const { privateKey } = (await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', privateKey)).toString(
      'base64',
    );
    t = await setup({
      FCM_PROJECT_ID: 'p',
      FCM_CLIENT_EMAIL: 'svc@p.iam.gserviceaccount.com',
      FCM_PRIVATE_KEY: `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----`,
    });
    const staff = await t.account('staff@lgu.gov.ph', 'staff');
    const ana = await t.account('ana@example.com');
    const ben = await t.account('ben@example.com');
    const report = newReport();
    await t.call('POST', '/reports', report, ana.token);
    await t.call('POST', `/reports/${report.id}/join`, undefined, ben.token);
    await t.call('POST', '/me/push-tokens', { token: 'ana-phone' }, ana.token);
    await t.call('POST', '/me/push-tokens', { token: 'stale' }, ben.token);
    await t.call(
      'POST',
      `/staff/groups/${report.id}/status`,
      { status: 'verified', labels },
      staff.token,
    );
    await t.settle();
    expect(sent.sort()).toEqual([
      'ana-phone: Road damage on Gorordo Ave: Verified',
      'stale: Road damage on Gorordo Ave: Verified',
    ]);
    // The token FCM rejected is gone.
    sent.length = 0;
    await t.call(
      'POST',
      `/staff/groups/${report.id}/update`,
      { note: 'Crew on Monday' },
      staff.token,
    );
    await t.settle();
    expect(sent).toEqual(['ana-phone: Road damage on Gorordo Ave: update from the LGU']);
    vi.unstubAllGlobals();
  });
});
