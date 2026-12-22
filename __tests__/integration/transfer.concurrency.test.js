// Testes de Concorrência - Transfer Repository
// Usa um PostgreSQL de verdade, porque mocks não reproduzem disputa entre transações.
// Rode com TEST_DATABASE_URL definida; sem ela, estes testes são pulados.

const { PrismaClient } = require('@prisma/client');

const url = process.env.TEST_DATABASE_URL;
const describeComBanco = url ? describe : describe.skip;

describeComBanco('Transferências simultâneas', () => {
  let prisma;
  let transferRepository;
  let ids = [];

  const criarUsuario = async (nome, balance) => {
    const chave = `${nome}-${process.pid}-${Date.now()}`;
    const user = await prisma.user.create({
      data: { fullName: nome, document: chave, email: `${chave}@teste.local`, password: 'x', balance }
    });
    ids.push(user.id);
    return user.id;
  };

  const saldo = async (id) =>
    Number((await prisma.user.findUnique({ where: { id } })).balance);

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    jest.doMock('../../src/database/prisma', () => prisma);
    transferRepository = require('../../src/repositories/transfer.repository');
  });

  // Apaga só o que o teste criou
  afterEach(async () => {
    await prisma.transfer.deleteMany({ where: { payerId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    ids = [];
  });

  afterAll(() => prisma.$disconnect());

  it('não deixa o saldo negativo quando o dinheiro só cobre uma transferência', async () => {
    const pagador = await criarUsuario('Pagador', 100);
    const recebedor = await criarUsuario('Recebedor', 0);

    const resultados = await Promise.allSettled(
      Array.from({ length: 5 }, () => transferRepository.executeTransfer(pagador, recebedor, 100))
    );

    const recusadas = resultados.filter((r) => r.status === 'rejected');
    expect(await saldo(pagador)).toBe(0);
    expect(await saldo(recebedor)).toBe(100);
    expect(await prisma.transfer.count({ where: { payerId: pagador } })).toBe(1);
    expect(recusadas).toHaveLength(4);
    recusadas.forEach((r) => {
      expect(r.reason.statusCode).toBe(400);
      expect(r.reason.message).toContain('Saldo insuficiente');
    });
  });

  it('conclui transferências cruzadas entre as mesmas contas', async () => {
    const a = await criarUsuario('A', 1000);
    const b = await criarUsuario('B', 1000);

    const resultados = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        i % 2 ? transferRepository.executeTransfer(a, b, 10) : transferRepository.executeTransfer(b, a, 10)
      )
    );

    expect(resultados.filter((r) => r.status === 'rejected')).toHaveLength(0);
    expect(await saldo(a)).toBe(1000);
    expect(await saldo(b)).toBe(1000);
  });
});
