// Seed de categorías (las que el frontend antes traía hardcodeadas).
// Corre en cada deploy (ver Dockerfile) y también se puede correr a mano
// con `npx prisma db seed`. Usa upsert por (name, type) así es idempotente:
// no duplica nada ni pisa ediciones que hayas hecho después vía /categories.
//
// Es JS plano (no .ts) a propósito: la imagen de runtime de Docker podda
// las devDependencies (incluye ts-node), así que un seed.ts necesitaría
// ts-node como dependency de producción solo para esto. Como el seed no
// necesita tipos, evitamos esa dependencia extra.
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const categories = [
  // Gastos — necesidades (needs)
  { name: 'Alimentación', type: 'expense', budgetGroup: 'needs' },
  { name: 'Transporte', type: 'expense', budgetGroup: 'needs' },
  { name: 'Vivienda', type: 'expense', budgetGroup: 'needs' },
  { name: 'Servicios', type: 'expense', budgetGroup: 'needs' },
  { name: 'Salud', type: 'expense', budgetGroup: 'needs' },
  { name: 'Educación', type: 'expense', budgetGroup: 'needs' },
  { name: 'Deudas', type: 'expense', budgetGroup: 'needs' },

  // Gastos — deseos (wants)
  { name: 'Entretenimiento', type: 'expense', budgetGroup: 'wants' },
  { name: 'Ropa', type: 'expense', budgetGroup: 'wants' },
  { name: 'Otra', type: 'expense', budgetGroup: 'wants' },

  // Gastos — ahorro/inversión (savings)
  { name: 'Ahorro / Inversión', type: 'expense', budgetGroup: 'savings' },

  // Ingresos — sin grupo de presupuesto
  { name: 'Salario', type: 'income', budgetGroup: null },
  { name: 'Otros ingresos', type: 'income', budgetGroup: null },
  { name: 'Otra', type: 'income', budgetGroup: null },
];

async function main() {
  for (const category of categories) {
    await prisma.category.upsert({
      where: { name_type: { name: category.name, type: category.type } },
      update: {},
      create: category,
    });
  }
  console.log(`✅ Seed de categorías completo (${categories.length} categorías).`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
