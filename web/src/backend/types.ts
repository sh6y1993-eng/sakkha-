export interface Backend {
  /** تسجيل دخول (مجهول) وإرجاع معرّف اللاعب. */
  signIn(): Promise<string>;
  /** مزوّدو الدخول المفعّلون فعلاً في المشروع (يُقرأ من إعدادات Supabase). */
  providers?(): Promise<{ google: boolean; apple: boolean }>;
  /** دخول عبر Google أو Apple: ينقل المتصفح لصفحة المزوّد ثم يعود. */
  signInWithProvider?(provider: 'google' | 'apple'): Promise<void>;
  call<T = unknown>(name: string, data: object): Promise<T>;
  watchDoc<T>(path: string, next: (data: T | undefined, fromCache: boolean) => void, error?: (e: Error) => void): () => void;
  watchList<T>(path: string, next: (rows: T[]) => void, error?: (e: Error) => void): () => void;
  /** نبضة حضور: يكتب وقت الخادم في المسار. */
  beat(path: string): Promise<void>;
}
