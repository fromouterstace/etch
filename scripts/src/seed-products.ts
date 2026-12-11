import { getUncachableStripeClient } from "./stripeClient";

type PlanSeed = {
  name: string;
  description: string;
  monthlyCents: number;
  yearlyCents: number;
  metadata: Record<string, string>;
};

const PLANS: PlanSeed[] = [
  {
    name: "etch Yard Starter",
    description:
      "Complete natural stone inventory, 21-stage Den tracking, public showroom, and reservation-locked quoting for single-yard distributors.",
    monthlyCents: 19900,
    yearlyCents: 199000,
    metadata: { tier: "starter", max_warehouses: "2", max_seats: "10" },
  },
  {
    name: "etch Distributor Pro",
    description:
      "Multi-warehouse slab lifecycle OS with AI supplier invoice & packing-list ingestion, branded email delivery, and automated payment reconciliation.",
    monthlyCents: 49900,
    yearlyCents: 499000,
    metadata: { tier: "pro", max_warehouses: "10", max_seats: "50" },
  },
];

async function seedProducts() {
  const stripe = await getUncachableStripeClient();
  console.log("Seeding etch SaaS subscription plans in Stripe...");

  for (const plan of PLANS) {
    const existing = await stripe.products.search({
      query: `name:'${plan.name}' AND active:'true'`,
    });

    let productId: string;
    if (existing.data.length > 0) {
      productId = existing.data[0]!.id;
      console.log(`Plan already exists: ${plan.name} (${productId})`);
    } else {
      const created = await stripe.products.create({
        name: plan.name,
        description: plan.description,
        metadata: plan.metadata,
      });
      productId = created.id;
      console.log(`Created product: ${created.name} (${productId})`);
    }

    const existingPrices = await stripe.prices.list({ product: productId, active: true, limit: 20 });
    const hasMonthly = existingPrices.data.some((p) => p.recurring?.interval === "month");
    const hasYearly = existingPrices.data.some((p) => p.recurring?.interval === "year");

    if (!hasMonthly) {
      const monthly = await stripe.prices.create({
        product: productId,
        unit_amount: plan.monthlyCents,
        currency: "usd",
        recurring: { interval: "month" },
      });
      console.log(`  Created monthly price: $${plan.monthlyCents / 100}/mo (${monthly.id})`);
    }
    if (!hasYearly) {
      const yearly = await stripe.prices.create({
        product: productId,
        unit_amount: plan.yearlyCents,
        currency: "usd",
        recurring: { interval: "year" },
      });
      console.log(`  Created yearly price: $${plan.yearlyCents / 100}/yr (${yearly.id})`);
    }
  }

  console.log("Done! Managed webhooks / syncBackfill will sync these plans to stripe.products & stripe.prices.");
}

seedProducts().catch((err) => {
  console.error("Failed to seed Stripe plans:", err);
  process.exit(1);
});
