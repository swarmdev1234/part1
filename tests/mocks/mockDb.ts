import { Collection, Db, MongoClient } from 'mongodb';
import { setMongoClient } from '../../src/database/connection.js';

export class MockCollection<T extends { _id?: any }> {
  private docs: T[] = [];

  constructor(public readonly name: string) {}

  clear() {
    this.docs = [];
  }

  async findOne(filter: any): Promise<T | null> {
    const matches = this.filterDocs(filter);
    return matches.length > 0 ? JSON.parse(JSON.stringify(matches[0])) : null;
  }

  find(filter: any = {}) {
    let results = this.filterDocs(filter);
    const cursor = {
      sort: (_sortObj: any) => cursor,
      skip: (_n: number) => cursor,
      limit: (_n: number) => cursor,
      toArray: async () => JSON.parse(JSON.stringify(results)),
    };
    return cursor as any;
  }

  async insertOne(doc: T): Promise<any> {
    const copy = JSON.parse(JSON.stringify(doc));
    if (!copy._id) {
      copy._id = `id_${Date.now()}_${Math.random()}`;
    }
    this.docs.push(copy);
    return { acknowledged: true, insertedId: copy._id };
  }

  async insertMany(newDocs: T[]): Promise<any> {
    for (const d of newDocs) {
      await this.insertOne(d);
    }
    return { acknowledged: true, insertedCount: newDocs.length };
  }

  async updateOne(filter: any, update: any): Promise<any> {
    const doc = this.findDoc(filter);
    if (!doc) {
      return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
    }

    this.applyUpdate(doc, update);
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  }

  async updateMany(filter: any, update: any): Promise<any> {
    const matches = this.filterDocs(filter);
    for (const doc of matches) {
      this.applyUpdate(doc, update);
    }
    return { acknowledged: true, matchedCount: matches.length, modifiedCount: matches.length };
  }

  async findOneAndUpdate(filter: any, update: any, _options?: any): Promise<T | null> {
    const doc = this.findDoc(filter);
    if (!doc) return null;
    this.applyUpdate(doc, update);
    return JSON.parse(JSON.stringify(doc));
  }

  async deleteOne(filter: any): Promise<any> {
    const index = this.docs.findIndex((d) => this.matchDoc(d, filter));
    if (index >= 0) {
      this.docs.splice(index, 1);
      return { acknowledged: true, deletedCount: 1 };
    }
    return { acknowledged: true, deletedCount: 0 };
  }

  async deleteMany(filter: any): Promise<any> {
    const before = this.docs.length;
    this.docs = this.docs.filter((d) => !this.matchDoc(d, filter));
    return { acknowledged: true, deletedCount: before - this.docs.length };
  }

  async createIndex(_spec: any, _options?: any): Promise<string> {
    return 'idx_mock';
  }

  private findDoc(filter: any): T | null {
    return this.docs.find((d) => this.matchDoc(d, filter)) || null;
  }

  private filterDocs(filter: any): T[] {
    if (!filter || Object.keys(filter).length === 0) {
      return [...this.docs];
    }
    return this.docs.filter((d) => this.matchDoc(d, filter));
  }

  private matchDoc(doc: any, filter: any): boolean {
    if (filter.$or && Array.isArray(filter.$or)) {
      return filter.$or.some((subFilter: any) => this.matchDoc(doc, subFilter));
    }

    for (const key of Object.keys(filter)) {
      if (key === '$or') continue;
      const expected = filter[key];
      const actual = this.getNestedValue(doc, key);

      if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
        if ('$in' in expected && Array.isArray(expected.$in)) {
          if (!expected.$in.includes(actual)) return false;
          continue;
        }
        if ('$ne' in expected) {
          if (actual === expected.$ne) return false;
          continue;
        }
      }

      if (actual !== expected) {
        return false;
      }
    }
    return true;
  }

  private getNestedValue(obj: any, path: string): any {
    const parts = path.split('.');
    let curr = obj;
    for (const p of parts) {
      if (curr == null) return undefined;
      if (Array.isArray(curr)) {
        return curr.map((item) => item[p]);
      }
      curr = curr[p];
    }
    return curr;
  }

  private applyUpdate(doc: any, update: any) {
    if (update.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        doc[k] = v;
      }
    }
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc)) {
        doc[k] = (doc[k] || 0) + (v as number);
      }
    }
  }
}

export class MockDb {
  private collections = new Map<string, MockCollection<any>>();

  collection<T extends { _id?: any }>(name: string): Collection<T> {
    if (!this.collections.has(name)) {
      this.collections.set(name, new MockCollection<T>(name));
    }
    return this.collections.get(name) as unknown as Collection<T>;
  }

  async command(cmd: any): Promise<any> {
    if (cmd.ping) {
      return { ok: 1 };
    }
    return { ok: 1 };
  }

  clearAll() {
    for (const col of this.collections.values()) {
      col.clear();
    }
  }
}

export function setupTestDatabase(): MockDb {
  const mockDb = new MockDb();
  const mockClient = {
    connect: async () => {},
    close: async () => {},
    db: () => mockDb,
  } as unknown as MongoClient;

  setMongoClient(mockClient, mockDb as unknown as Db);
  return mockDb;
}
