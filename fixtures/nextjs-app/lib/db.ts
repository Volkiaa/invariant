export const db = {
  users: { all: async () => [], create: async (data: { email: string }) => ({ id: 1, email: data.email }) },
  exportAll: async () => [],
};
