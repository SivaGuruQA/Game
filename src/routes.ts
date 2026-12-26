export interface RouteDefinition {
  id: string;
  name: string;
  subtitle: string;
  startLat: number;
  startLon: number;
  /** Compass heading in degrees (0 = North, 90 = East) */
  headingDeg: number;
  themeColor: number;
}

export const CHENNAI_ROUTES: RouteDefinition[] = [
  {
    id: 'cyber-chennai',
    name: '⚡ Neo-Chennai 2099',
    subtitle: 'Cyberpunk skyway, flying cars & hover-metro',
    startLat: 13.0125,
    startLon: 80.2145,
    headingDeg: 40,
    themeColor: 0x06b6d4,
  },
  {
    id: 'anna-salai',
    name: 'Anna Salai',
    subtitle: 'Guindy to LIC stretch',
    startLat: 13.0125,
    startLon: 80.2145,
    headingDeg: 40,
    themeColor: 0xf59e0b,
  },
  {
    id: 'marina',
    name: 'Marina Beach',
    subtitle: 'Kamarajar Salai coast',
    startLat: 13.0382,
    startLon: 80.2792,
    headingDeg: 14,
    themeColor: 0x06b6d4,
  },
  {
    id: 'omr',
    name: 'OMR Expressway',
    subtitle: 'Tidel Park IT corridor',
    startLat: 12.9896,
    startLon: 80.2484,
    headingDeg: 195,
    themeColor: 0x8b5cf6,
  },
  {
    id: 'tnagar',
    name: 'T. Nagar',
    subtitle: 'Usman Road shopping run',
    startLat: 13.0338,
    startLon: 80.2304,
    headingDeg: 12,
    themeColor: 0xec4899,
  },
];

export const LANE_POSITIONS = [-3.6, 0, 3.6] as const;
export const ROAD_HALF_WIDTH = 6.2;

/** Convert lat/lon to Web Mercator tile coordinates at zoom z */
export function latLonToTile(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const latRad = (lat * Math.PI) / 180;
  const n = Math.pow(2, zoom);
  const x = ((lon + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

/** Meters per tile at a given latitude and zoom level */
export function metersPerTile(lat: number, zoom: number): number {
  const earthCircumference = 40075016.686;
  return (earthCircumference * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
}

/** Offset lat/lon by local forward distance (meters) along a compass heading */
export function advanceLatLon(
  startLat: number,
  startLon: number,
  distanceMeters: number,
  headingDeg: number
): { lat: number; lon: number } {
  const rad = (headingDeg * Math.PI) / 180;
  const dNorth = distanceMeters * Math.cos(rad);
  const dEast = distanceMeters * Math.sin(rad);
  const lat = startLat + dNorth / 111320;
  const lon = startLon + dEast / (111320 * Math.cos((startLat * Math.PI) / 180));
  return { lat, lon };
}