/** The zip reader foliate-js bundles (zip.js), used to read a downloaded CBZ when offline. */
declare module "foliate-js/vendor/zip.js" {
  export function configure(opts: { useWebWorkers?: boolean }): void;
  export interface ZipEntry {
    filename: string;
    directory: boolean;
    uncompressedSize: number;
    getData<T>(writer: unknown): Promise<T>;
  }
  export class BlobReader {
    constructor(blob: Blob);
  }
  export class BlobWriter {
    constructor(type?: string);
  }
  export class ZipReader {
    constructor(reader: BlobReader);
    getEntries(): Promise<ZipEntry[]>;
    close(): Promise<void>;
  }
}
