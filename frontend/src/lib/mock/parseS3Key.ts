export type ParsedS3 = {
  key: string;
  facilityName: string;
  yyyy: string;
  mm: string;
  dd: string;
  date: string;        // YYYY-MM-DD
  fileName: string;    // basename
  sensorId: string;    // {sensor_name}
  ts: string;          // yyyymmddHHMMss
  recordCycle: string; // 60s etc
};

export function parseS3Key(key: string): ParsedS3 | null {
  // {facility}/{YYYY}/{MM}/{DD}/{sensor}_{yyyyMMddHHmmss}_{cycle}.csv
  const parts = key.split("/");
  if (parts.length < 5) return null;

  const [facilityName, yyyy, mm, dd, fileName] = parts;
  const m = fileName.match(/^([^_]+)_(\d{14})_([^\.]+)\.csv$/);
  if (!m) return null;

  const sensorId = m[1];
  const ts = m[2];
  const recordCycle = m[3];

  return {
    key,
    facilityName,
    yyyy,
    mm,
    dd,
    date: `${yyyy}-${mm}-${dd}`,
    fileName,
    sensorId,
    ts,
    recordCycle,
  };
}

