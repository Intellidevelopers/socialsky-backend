import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express, { Request, Response } from 'express';

import { validate } from '../../../shared/middleware/validate.middleware';
import { errorHandler } from '../../../shared/middleware/error.middleware';
import { authenticate } from '../../../shared/middleware/auth.middleware';
import { feedQuerySchema, postIdParamSchema } from '../posts.validation';

interface HttpResult {
  status: number;
  body: any;
}

type Get = (url: string, headers?: Record<string, string>) => Promise<HttpResult>;

/**
 * Boots the given app on an ephemeral port, hands the test a request helper and
 * always shuts the server down afterwards.
 */
const withServer = async (app: express.Express, run: (get: Get) => Promise<void>) => {
  const server = await new Promise<http.Server>((resolve) => {
    const started = app.listen(0, () => resolve(started));
  });

  const { port } = server.address() as AddressInfo;

  const get: Get = (url, headers) =>
    new Promise<HttpResult>((resolve, reject) => {
      const req = http.request({ port, path: url, method: 'GET', headers }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: raw ? JSON.parse(raw) : null })
        );
      });
      req.on('error', reject);
      req.end();
    });

  try {
    await run(get);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
};

/**
 * Mirrors the shape of `posts.routes.ts`: the same real `validate` middleware and
 * the same real schemas, with stub controllers that echo the (post-sanitization)
 * query object back to the test.
 *
 * `staticRoutes: false` reproduces the reported failure mode — `/liked` and
 * `/following` are swallowed by the dynamic `/:id` route.
 */
const buildPostsApp = (options: { guarded?: boolean; staticRoutes?: boolean } = {}) => {
  const { guarded = false, staticRoutes = true } = options;
  const app = express();
  const router = express.Router();

  const echo = (name: string) => (req: Request, res: Response) =>
    res.status(200).json({ handler: name, query: req.query });

  if (guarded) router.use(authenticate);

  if (staticRoutes) {
    router.get('/', validate(feedQuerySchema), echo('getFeed'));
    router.get('/me', validate(feedQuerySchema), echo('getMyPosts'));
    router.get('/bookmarked', validate(feedQuerySchema), echo('getBookmarkedPosts'));
    router.get('/liked', validate(feedQuerySchema), echo('getLikedPosts'));
    router.get('/following', validate(feedQuerySchema), echo('getFollowingFeed'));
    router.get('/friends', validate(feedQuerySchema), echo('getFriendsFeed'));
    router.get('/global/:type', validate(feedQuerySchema), echo('getGlobalFeed'));
  }

  router.get('/:id', validate(postIdParamSchema), echo('getPost'));

  app.use('/api/v1/posts', router);
  app.use(errorHandler);

  return app;
};

// ── Valid pagination ──────────────────────────────────────────────────────────

test('GET /posts/liked?limit=50&page=1 resolves to the liked handler with numeric pagination', async () => {
  await withServer(buildPostsApp(), async (get) => {
    const { status, body } = await get('/api/v1/posts/liked?limit=50&page=1');

    assert.equal(status, 200);
    assert.equal(body.handler, 'getLikedPosts');
    assert.equal(body.query.limit, 50);
    assert.equal(typeof body.query.limit, 'number');
    assert.equal(body.query.page, 1);
    assert.equal(typeof body.query.page, 'number');
  });
});

test('GET /posts/following?limit=20&page=1 resolves to the following handler with numeric pagination', async () => {
  await withServer(buildPostsApp(), async (get) => {
    const { status, body } = await get('/api/v1/posts/following?limit=20&page=1');

    assert.equal(status, 200);
    assert.equal(body.handler, 'getFollowingFeed');
    assert.equal(body.query.limit, 20);
    assert.equal(typeof body.query.limit, 'number');
    assert.equal(body.query.page, 1);
    assert.equal(typeof body.query.page, 'number');
  });
});

test('GET /posts/friends?limit=20&page=1 resolves to the dedicated friends handler', async () => {
  await withServer(buildPostsApp(), async (get) => {
    const { status, body } = await get('/api/v1/posts/friends?limit=20&page=1');

    assert.equal(status, 200);
    assert.equal(body.handler, 'getFriendsFeed');
    assert.equal(body.query.limit, 20);
    assert.equal(body.query.page, 1);
  });
});

test('GET /posts/me?limit=20&page=1 resolves to the getMyPosts handler', async () => {
  await withServer(buildPostsApp(), async (get) => {
    const { status, body } = await get('/api/v1/posts/me?limit=20&page=1');

    assert.equal(status, 200);
    assert.equal(body.handler, 'getMyPosts');
    assert.equal(body.query.limit, 20);
    assert.equal(body.query.page, 1);
  });
});

test('GET /posts/global/trending?limit=25&page=1 resolves to getGlobalFeed handler', async () => {
  await withServer(buildPostsApp(), async (get) => {
    const { status, body } = await get('/api/v1/posts/global/trending?limit=25&page=1');

    assert.equal(status, 200);
    assert.equal(body.handler, 'getGlobalFeed');
    assert.equal(body.query.limit, 25);
    assert.equal(body.query.page, 1);
  });
});

test('pagination defaults are applied when limit/page are omitted', async () => {
  await withServer(buildPostsApp(), async (get) => {
    const { status, body } = await get('/api/v1/posts/liked');

    assert.equal(status, 200);
    assert.equal(body.query.limit, 10);
    assert.equal(body.query.page, 1);
    assert.equal(typeof body.query.limit, 'number');
    assert.equal(typeof body.query.page, 'number');
  });
});

test('sanitizers persist: cursor is trimmed and reelsOnly becomes a boolean', async () => {
  await withServer(buildPostsApp(), async (get) => {
    const { status, body } = await get('/api/v1/posts/liked?limit=20&page=1&cursor=%20abc%20&reelsOnly=true');

    assert.equal(status, 200);
    assert.equal(body.query.cursor, 'abc');
    assert.equal(body.query.reelsOnly, true);
    assert.equal(typeof body.query.reelsOnly, 'boolean');
  });
});

test('unexpected query parameters are ignored, not rejected', async () => {
  await withServer(buildPostsApp(), async (get) => {
    const { status, body } = await get('/api/v1/posts/liked?limit=20&page=1&sort=newest&unknown=x');

    assert.equal(status, 200);
    assert.equal(body.query.limit, 20);
    assert.equal(body.query.sort, 'newest');
  });
});

// ── Invalid pagination ────────────────────────────────────────────────────────

const invalidPaginationCases: Array<{ url: string; field: string }> = [
  { url: '/api/v1/posts/liked?limit=0&page=1', field: 'limit' },
  { url: '/api/v1/posts/liked?limit=51&page=1', field: 'limit' },
  { url: '/api/v1/posts/liked?limit=abc&page=1', field: 'limit' },
  { url: '/api/v1/posts/following?limit=20&page=0', field: 'page' },
  { url: '/api/v1/posts/following?limit=20&page=1.5', field: 'page' },
  { url: '/api/v1/posts/following?limit=20&page=1&postId=invalid-post-id', field: 'postId' },
];

for (const { url, field } of invalidPaginationCases) {
  test(`rejects ${url} with 400 VALIDATION_ERROR naming "${field}"`, async () => {
    await withServer(buildPostsApp(), async (get) => {
      const { status, body } = await get(url);

      assert.equal(status, 400);
      assert.equal(body.success, false);
      assert.equal(body.error.code, 'VALIDATION_ERROR');
      assert.equal(body.error.message, 'Validation failed');

      const rejection = body.error.details.find((detail: any) => detail.path === field);
      assert.ok(rejection, `expected a rejection for "${field}" in ${JSON.stringify(body.error.details)}`);
      assert.equal(rejection.location, 'query');
    });
  });
}

test('limit=50 at the top of the allowed range is accepted', async () => {
  await withServer(buildPostsApp(), async (get) => {
    const { status } = await get('/api/v1/posts/following?limit=50&page=1');
    assert.equal(status, 200);
  });
});

test('valid postId is accepted in feed queries', async () => {
  await withServer(buildPostsApp(), async (get) => {
    const { status, body } = await get('/api/v1/posts/following?limit=20&page=1&postId=507f1f77bcf86cd799439011');
    assert.equal(status, 200);
    assert.equal(body.query.postId, '507f1f77bcf86cd799439011');
  });
});

// ── Route conflicts (static vs dynamic) ───────────────────────────────────────

test('a dynamic /:id route registered first swallows /liked and produces the reported 400', async () => {
  await withServer(buildPostsApp({ staticRoutes: false }), async (get) => {
    const { status, body } = await get('/api/v1/posts/liked?limit=50&page=1');

    assert.equal(status, 400);
    assert.equal(body.error.code, 'VALIDATION_ERROR');

    // The signature of the collision: the id param is validated as a Mongo id,
    // while limit/page are valid and never even looked at.
    const rejection = body.error.details[0];
    assert.equal(rejection.path, 'id');
    assert.equal(rejection.location, 'params');
    assert.equal(rejection.msg, 'Invalid post ID');
  });
});

test('the real route table registers every static feed path above the dynamic /:id route', () => {
  // Assert against the compiled artifact the server actually runs (npm start ->
  // node dist/server.js), so the guard survives any build drift.
  const routeFile = path.join(__dirname, '..', 'posts.routes.js');
  const source = fs.readFileSync(routeFile, 'utf8');

  const getPaths: string[] = [];
  const getRoute = /router\.get\(\s*['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = getRoute.exec(source)) !== null) getPaths.push(match[1]);

  assert.ok(getPaths.includes('/liked'), `expected /liked in ${JSON.stringify(getPaths)}`);
  assert.ok(getPaths.includes('/following'), `expected /following in ${JSON.stringify(getPaths)}`);
  assert.ok(getPaths.includes('/friends'), `expected /friends in ${JSON.stringify(getPaths)}`);

  const dynamicIndex = getPaths.indexOf('/:id');
  assert.notEqual(dynamicIndex, -1, 'expected the single-post route to exist');

  const staticBeforeDynamic = getPaths
    .slice(0, dynamicIndex)
    .filter((routePath) => !routePath.includes(':'));

  for (const routePath of ['/liked', '/following', '/friends', '/bookmarked', '/me']) {
    assert.ok(
      staticBeforeDynamic.includes(routePath),
      `${routePath} must be registered before /:id, got order ${JSON.stringify(getPaths)}`
    );
  }
});

// ── Authentication ────────────────────────────────────────────────────────────

test('unauthenticated requests are rejected with 401 before validation runs', async () => {
  await withServer(buildPostsApp({ guarded: true }), async (get) => {
    for (const url of [
      '/api/v1/posts/liked?limit=50&page=1',
      '/api/v1/posts/following?limit=20&page=1',
    ]) {
      const { status, body } = await get(url);

      assert.equal(status, 401);
      assert.equal(body.error.code, 'AUTHENTICATION_REQUIRED');
      // Not a validation failure: auth is evaluated before any schema.
      assert.notEqual(body.error.code, 'VALIDATION_ERROR');
    }
  });
});
