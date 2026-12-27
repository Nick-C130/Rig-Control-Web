import http from 'http';

// Local stand-in for the POTA park list and the CAPAD border service. server/parks.ts downloads
// from the server process, so page.route can't mock them; playwright.config.ts points
// RCW_PARKS_URL and RCW_CAPAD_URL here.
export const PARKS_FIXTURE_PORT = 3181;
export const PARKS_FIXTURE_URL = `http://127.0.0.1:${PARKS_FIXTURE_PORT}/parks`;
export const CAPAD_FIXTURE_URL = `http://127.0.0.1:${PARKS_FIXTURE_PORT}/capad`;

const park = (reference: string, name: string, longitude: number) => ({
  reference, name, latitude: -33.5, longitude, locationDesc: 'AU-NSW',
});
const PARKS = [park('AU-9001', 'Fixture Ridge National Park', 151.0), park('AU-9002', 'Fixture State Forest', 151.05)];

// A square round the first park's pin. The state forest has none, as in the real data.
const BORDERS = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: { NAME: 'Fixture Ridge', TYPE: 'National Park', STATE: 'NSW' },
    geometry: {
      type: 'Polygon',
      coordinates: [[[150.98, -33.52], [151.02, -33.52], [151.02, -33.48], [150.98, -33.48], [150.98, -33.52]]],
    },
  }],
};

let serverInstance: http.Server | null = null;

export function startParksFixtureServer(): Promise<void> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      // Layer 0 is land, layer 1 marine.
      const layer = req.url?.startsWith('/capad/1/') ? { features: [] } : BORDERS;
      res.end(JSON.stringify(req.url?.startsWith('/capad') ? layer : PARKS));
    });
    server.once('error', reject);
    server.listen(PARKS_FIXTURE_PORT, '127.0.0.1', () => {
      serverInstance = server;
      resolve();
    });
  });
}

export function stopParksFixtureServer(): Promise<void> {
  return new Promise((resolve) => {
    if (!serverInstance) { resolve(); return; }
    const s = serverInstance;
    serverInstance = null;
    s.close(() => resolve());
  });
}
