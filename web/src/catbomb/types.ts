export interface CbTransport {
  /** تسجيل دخول مجهول (أو استعادة الجلسة) وإرجاع معرّف اللاعب. */
  signIn(): Promise<string>;
  call<T = unknown>(name: string, data?: object): Promise<T>;
  /** خبرة قنبلة القط وخبرة صكّها (للقراءة). اختيارية: بعض النواقل لا تدعمها. */
  xp?(): Promise<{ cb: number; sakkha: number }>;
}
