let isOfferCronRunning = false;
let isPayoutCronRunning = false;

module.exports = {
  /**
   * Cron job to check and expire offers every hour
   */
  "0 * * * *": async ({ strapi }: { strapi: any }) => {
    if (isOfferCronRunning) return;
    isOfferCronRunning = true;
    try {
      const now = new Date();
      const expiredOffers = await strapi.entityService.findMany(
        "api::offer.offer",
        {
          filters: {
            status: "accepted",
            expiresAt: { $lt: now.toISOString() },
          },
          fields: ["id"],
          populate: { product: { fields: ["id"] } },
          limit: 100,
        }
      );

      let expiredCount = 0;
      for (const offer of expiredOffers) {
        await strapi.entityService.update("api::offer.offer", offer.id, {
          data: { status: "expired" },
        });

        if (offer.product?.id) {
          const product = await strapi.entityService.findOne(
            "api::product.product",
            offer.product.id,
            { fields: ["productStatus"] }
          );
          if (product && product.productStatus !== "sold") {
            await strapi.entityService.update(
              "api::product.product",
              offer.product.id,
              { data: { productStatus: "active" } }
            );
          }
        }

        expiredCount++;
      }

      if (expiredCount > 0) {
        strapi.log.info(`[CRON] Expired ${expiredCount} offers`);
      }
    } catch (error) {
      strapi.log.error("[CRON] Error expiring offers:", error);
    } finally {
      isOfferCronRunning = false;
    }
  },

  /**
   * Cron job to check 48-hour dispute window expiration and mark seller payout ELIGIBLE
   * Runs every 5 minutes (Idempotent, overlap-guarded, and batched)
   */
  "*/5 * * * *": async ({ strapi }: { strapi: any }) => {
    if (isPayoutCronRunning) return;
    isPayoutCronRunning = true;
    try {
      const now = new Date();
      const nowMs = now.getTime();
      const batchSize = 100;
      let start = 0;

      while (true) {
        const deliveredOrders = (await strapi.entityService.findMany(
          "api::order.order",
          {
            filters: {
              orderStatus: { $in: ["delivered", "DELIVERED"] },
              deliveredAt: { $notNull: true },
              $or: [
                { payoutStatus: { $null: true } },
                { payoutStatus: { $notIn: ["PAID", "PROCESSING", "TRANSFERRED", "CANCELLED"] } },
              ],
            } as any,
            fields: [
              "id",
              "deliveredAt",
              "disputeDeadline",
              "paymentStatus",
              "payoutStatus",
              "disputeWindowStatus",
            ],
            sort: { id: "asc" },
            start,
            limit: batchSize,
          }
        )) as any[];

        if (deliveredOrders.length === 0) break;

        const dueOrders: Array<{ order: any; disputeDeadlineTime: number }> = [];
        for (const order of deliveredOrders) {
          const currentPayoutStatus = (order.payoutStatus || "").toUpperCase();
          if (["PAID", "PROCESSING", "TRANSFERRED", "CANCELLED"].includes(currentPayoutStatus)) {
            continue;
          }
          if (
            currentPayoutStatus === "ELIGIBLE" &&
            (order.disputeWindowStatus || "").toUpperCase() === "CLOSED"
          ) {
            continue;
          }

          const deliveredTime = new Date(order.deliveredAt).getTime();
          const disputeDeadlineTime = order.disputeDeadline
            ? new Date(order.disputeDeadline).getTime()
            : deliveredTime + 48 * 60 * 60 * 1000;

          if (nowMs >= disputeDeadlineTime) {
            dueOrders.push({ order, disputeDeadlineTime });
          }
        }

        if (dueOrders.length > 0) {
          const dueOrderIds = dueOrders.map((entry) => Number(entry.order.id));
          const batchDisputes = (await strapi.entityService.findMany(
            "api::dispute.dispute",
            {
              filters: { order: { id: { $in: dueOrderIds } } } as any,
              fields: ["status"],
              populate: { order: { fields: ["id"] } },
              limit: 500,
            }
          )) as any[];

          const disputesByOrderId = new Map<number, any[]>();
          for (const disp of batchDisputes) {
            const oid = Number(disp.order?.id ?? disp.order);
            if (!oid) continue;
            const existingList = disputesByOrderId.get(oid) ?? [];
            existingList.push(disp);
            disputesByOrderId.set(oid, existingList);
          }

          for (const { order, disputeDeadlineTime } of dueOrders) {
            const disputes = disputesByOrderId.get(Number(order.id)) ?? [];

            const hasActiveDispute = disputes.some((d: any) =>
              ["OPEN", "UNDER_REVIEW", "AWAITING_INFORMATION"].includes(
                (d.status || "").toUpperCase()
              )
            );

            const isRefunded =
              (order.paymentStatus || "").toLowerCase() === "refunded" ||
              disputes.some(
                (d: any) => (d.status || "").toUpperCase() === "RESOLVED_REFUND"
              );

            const currentPayoutStatus = (order.payoutStatus || "").toUpperCase();
            if (!isRefunded) {
              if (hasActiveDispute) {
                if (currentPayoutStatus !== "ON_HOLD") {
                  await strapi.entityService.update(
                    "api::order.order",
                    order.id,
                    {
                      data: { payoutStatus: "ON_HOLD" } as any,
                    }
                  );
                  strapi.log.info(
                    `[CRON] Order #${order.id} payout placed ON_HOLD due to active dispute`
                  );
                }
              } else if (
                currentPayoutStatus !== "ELIGIBLE" ||
                order.disputeWindowStatus !== "CLOSED"
              ) {
                await strapi.entityService.update(
                  "api::order.order",
                  order.id,
                  {
                    data: {
                      disputeWindowStatus: "CLOSED",
                      payoutStatus: "ELIGIBLE",
                      payoutEligibleAt: new Date(
                        disputeDeadlineTime
                      ).toISOString(),
                    } as any,
                  }
                );
                strapi.log.info(
                  `[CRON] Order #${order.id} marked ELIGIBLE for seller payout (48h passed, no disputes)`
                );
              }
            }
          }
        }

        if (deliveredOrders.length < batchSize) break;
        start += batchSize;
      }
    } catch (error) {
      strapi.log.error(
        "[CRON] Error evaluating 48h dispute window eligibility:",
        error
      );
    } finally {
      isPayoutCronRunning = false;
    }
  },
};
