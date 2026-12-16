/** واجهة التخزين التي يعتمد عليها منطق الخادم (Postgres في الإنتاج). */
export interface Tx {
  get<T>(path: string): Promise<T | undefined>;
  set(path: string, data: object): void;
  delete(path: string): void;
}

export interface Store {
  /** معاملة ذرّية. كل القراءات يجب أن تسبق أي كتابة. */
  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}
