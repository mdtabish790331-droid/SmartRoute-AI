// Map par dikhne wale extra pins (ghumne ki jagah, khane ki jagah, toll plaza).
export type MapPin = {
  kind: "attraction" | "restaurant" | "toll";
  name: string;
  lat: number;
  lon: number;
  detail?: string | null;
  url?: string | null;
};