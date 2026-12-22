// Transfer Repository - Camada de acesso ao banco de dados
// Responsável por todas as operações de banco relacionadas a transferências

const prisma = require('../database/prisma');
const AppError = require('../errors/AppError');

const transferRepository = {
  // Cria uma transferência (usado dentro de transação)
  async create(data, tx = prisma) {
    return tx.transfer.create({
      data: {
        value: data.value,
        payerId: data.payerId,
        payeeId: data.payeeId
      }
    });
  },

  // Busca transferência por ID
  async findById(id) {
    return prisma.transfer.findUnique({
      where: { id: Number(id) },
      include: {
        payer: {
          select: { id: true, fullName: true, email: true }
        },
        payee: {
          select: { id: true, fullName: true, email: true }
        }
      }
    });
  },

  // Lista todas as transferências
  async findAll() {
    return prisma.transfer.findMany({
      include: {
        payer: {
          select: { id: true, fullName: true }
        },
        payee: {
          select: { id: true, fullName: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
  },

  // Executa a transferência dentro de uma transação
  // Isso garante que se algo der errado, tudo é revertido
  async executeTransfer(payerId, payeeId, value) {
    return prisma.$transaction(async (tx) => {
      // Debita só se ainda houver saldo no momento do UPDATE. A checagem feita
      // no service pode estar desatualizada se outra transferência terminou antes.
      const debit = async () => {
        const { count } = await tx.user.updateMany({
          where: { id: payerId, balance: { gte: value } },
          data: { balance: { decrement: value } }
        });
        if (count === 0) {
          throw new AppError('Saldo insuficiente para concluir a transferência');
        }
      };

      const credit = () =>
        tx.user.update({
          where: { id: payeeId },
          data: { balance: { increment: value } }
        });

      // Atualiza as contas sempre em ordem de id, para que transferências
      // cruzadas (A→B e B→A) não travem uma à outra (deadlock)
      const steps = payerId < payeeId ? [debit, credit] : [credit, debit];
      for (const step of steps) await step();

      const payer = await tx.user.findUnique({ where: { id: payerId } });
      const payee = await tx.user.findUnique({ where: { id: payeeId } });

      // Registra a transferência
      const transfer = await tx.transfer.create({
        data: { value, payerId, payeeId }
      });

      return { transfer, payer, payee };
    });
  }
};

module.exports = transferRepository;
