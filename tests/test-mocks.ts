export const overrideMethod = (
  context: { after: (fn: () => void) => void },
  target: object,
  key: string,
  implementation: (...args: any[]) => any,
) => {
  const original = (target as any)[key];
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    writable: true,
    value: implementation,
  });
  context.after(() => {
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: original,
    });
  });
  return implementation;
};
