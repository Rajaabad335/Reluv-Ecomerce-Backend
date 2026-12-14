/**
 * product controller
 */

import { factories } from "@strapi/strapi";
import { createNotification } from "../../../lib/createNotification";
import product from "../routes/product";

type ConditionValue =
  | "new with tags"
  | "new without tags"
  | "Used - very_good"
  | "Used - good"
  | "Used - satisfactory";

const CONDITION_VALUES = new Set([
  "new with tags",
  "new without tags",
  "Used - very_good",
  "Used - good",
  "Used - satisfactory",
]);

const normalizeCondition = (value: any): ConditionValue | null => {
  if (value == null) return null;
  const normalized = String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (CONDITION_VALUES.has(normalized)) return normalized as ConditionValue;
  if (normalized === "new") return "new_without_tags" as ConditionValue;
  return null;
};

const conditionToLabel = (value: string): string =>
  String(value || "")
    .trim()
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const toBlocks = (value: any): any => {
  const text = String(value ?? "").trim();
  return [
    {
      type: "paragraph",
      children: [
        {
          type: "text",
          text,
        },
      ],
    },
  ];
};

const blocksToText = (value: any): string => {
  if (!Array.isArray(value)) return "";
  const parts: string[] = [];
  for (const block of value) {
    if (!block || !Array.isArray(block.children)) continue;
    for (const child of block.children) {
      if (typeof child?.text === "string" && child.text.trim().length > 0) {
        parts.push(child.text.trim());
      }
    }
  }
  return parts.join(" ").trim();
};

const parseNumberOrNull = (value: any): number | null => {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const parsePositiveInt = (value: any, fallback: number): number => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return parsed;
};

const normalizeSort = (value: any): "newest" | "price_asc" | "price_desc" => {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase();
  if (normalized === "price: low to high" || normalized === "price_asc")
    return "price_asc";
  if (normalized === "price: high to low" || normalized === "price_desc")
    return "price_desc";
  return "newest";
};

const normalizeCode = (value: any): string => {
  const code = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  // Any code that starts with "brand_" or equals "brands" → "brand"
  if (code === "brand" || code === "brands" || code.startsWith("brand_"))
    return "brand";

  // Any code that contains "size" → "size"
  if (code === "size" || code === "sizes" || code.includes("size"))
    return "size";

  return code;
};

const toLookupValues = (value: any): string[] => {
  if (value == null) return [];
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item ?? "").trim())
      .filter((item) => item.length > 0);
  }
  if (typeof value === "object") {
    const candidates = [
      value.id,
      value.value,
      value.slug,
      value.name,
      value.title,
    ];
    return candidates
      .map((item) => String(item ?? "").trim())
      .filter((item) => item.length > 0);
  }
  const text = String(value).trim();
  return text ? [text] : [];
};

const getFirstScalarText = (value: any): string => {
  const lookupValues = toLookupValues(value);
  return lookupValues[0] ?? "";
};

const createPublishedPav = async (strapi: any, data: Record<string, any>) => {
  if (typeof strapi?.documents === "function") {
    return strapi
      .documents("api::product-attribute-value.product-attribute-value")
      .create({
        data,
        status: "published",
      });
  }

  return strapi.entityService.create(
    "api::product-attribute-value.product-attribute-value",
    {
      data,
    },
  );
};

const upsertPublishedPav = async (
  strapi: any,
  productId: number,
  categoryAttributeId: number,
  data: Record<string, any>,
) => {
  const existing = await strapi.entityService.findMany(
    "api::product-attribute-value.product-attribute-value",
    {
      filters: {
        product: { id: { $eq: productId } },
        category_attribute: { id: { $eq: categoryAttributeId } },
      },
      fields: ["id"],
      limit: 1,
    },
  );

  const existingId = existing?.[0]?.id;

  if (existingId) {
    if (typeof strapi?.documents === "function") {
      const existingDoc = await strapi.entityService.findOne(
        "api::product-attribute-value.product-attribute-value",
        existingId,
        { fields: ["documentId"] },
      );
      if (existingDoc?.documentId) {
        return strapi
          .documents("api::product-attribute-value.product-attribute-value")
          .update({
            documentId: existingDoc.documentId,
            data,
            status: "published",
          });
      }
    }
    return strapi.entityService.update(
      "api::product-attribute-value.product-attribute-value",
      existingId,
      { data },
    );
  }

  if (typeof strapi?.documents === "function") {
    return strapi
      .documents("api::product-attribute-value.product-attribute-value")
      .create({ data, status: "published" });
  }
  return strapi.entityService.create(
    "api::product-attribute-value.product-attribute-value",
    { data },
  );
};

const extractDynamicEntries = (
  input: any,
): Array<{ code: string; rawValue: any }> => {
  if (!input) return [];

  if (Array.isArray(input)) {
    return input
      .map((row: any) => {
        if (!row || typeof row !== "object") return null;
        const code =
          row.code ??
          row.key ??
          row.attributeCode ??
          row.attribute_code ??
          row?.attribute?.code ??
          row?.attribute?.key ??
          row?.name;
        const rawValue =
          row.value ??
          row.selectedValue ??
          row.selected_value ??
          row.optionValue ??
          row.option_value ??
          row.option?.value ??
          row.option?.id ??
          row.id ??
          null;
        const normalizedCode = normalizeCode(code);
        if (!normalizedCode) return null;
        return { code: normalizedCode, rawValue };
      })
      .filter((row): row is { code: string; rawValue: any } => Boolean(row));
  }

  if (typeof input === "object") {
    return Object.entries(input)
      .map(([code, rawValue]) => ({
        code: normalizeCode(code),
        rawValue,
      }))
      .filter((row) => Boolean(row.code));
  }

  return [];
};

let categorySchemaPromise = null;

const getCategorySchema = async (strapi: any) => {
  if (categorySchemaPromise) return categorySchemaPromise;

  categorySchemaPromise = (async () => {
    const columnRows = await strapi.db
      .connection("information_schema.columns")
      .select("column_name")
      .where({ table_name: "categories" });

    const columns = new Set(columnRows.map((row: any) => row.column_name));
    const parentColumn = columns.has("category_id")
      ? "category_id"
      : columns.has("categoryId")
        ? "categoryId"
        : null;

    if (parentColumn) {
      return {
        mode: "direct",
        parentColumn,
      };
    }

    const linkRows = await strapi.db
      .connection("information_schema.columns")
      .select("table_name", "column_name")
      .where("table_name", "like", "categories%lnk");

    const byTable = new Map<string, string[]>();
    for (const row of linkRows as any[]) {
      const tableName = String(row.table_name);
      const cols = byTable.get(tableName) ?? [];
      cols.push(String(row.column_name));
      byTable.set(tableName, cols);
    }

    for (const [tableName, tableColumns] of byTable) {
      const categoryCols = tableColumns.filter(
        (c) => c.toLowerCase().includes("category") && c.endsWith("_id"),
      );
      if (categoryCols.length >= 2) {
        const invCol = categoryCols.find((c) =>
          c.toLowerCase().includes("inv_"),
        );
        const childColumn = invCol
          ? (categoryCols.find((c) => c !== invCol) ?? null)
          : categoryCols[0];
        const parentColumn = invCol ?? categoryCols[1];

        if (childColumn && parentColumn) {
          return {
            mode: "link",
            linkTable: tableName,
            childColumn,
            parentColumn,
          };
        }
      }
    }

    return {
      mode: "direct",
      parentColumn: null,
    };
  })();

  try {
    return await categorySchemaPromise;
  } catch (error) {
    categorySchemaPromise = null;
    throw error;
  }
};

const getCategoryIdsWithDescendants = async (
  strapi: any,
  categoryInput: string,
): Promise<number[]> => {
  const input = String(categoryInput || "").trim();
  if (!input) return [];

  const categories = (await strapi.entityService.findMany(
    "api::category.category",
    {
      filters: {
        $or: [{ slug: { $eqi: input } }, { name: { $eqi: input } }],
      },
      fields: ["id"],
      limit: 1,
    },
  )) as any[];

  const rootId = categories?.[0]?.id ? Number(categories[0].id) : null;
  if (!Number.isInteger(rootId) || rootId <= 0) return [];

  let schema: any = null;
  try {
    schema = await getCategorySchema(strapi);
  } catch (_) {
    schema = null;
  }

  if (!schema || (schema.mode === "direct" && !schema.parentColumn)) {
    return [rootId];
  }

  const seen = new Set<number>([rootId]);
  let frontier = [rootId];

  while (frontier.length > 0) {
    const next: number[] = [];

    if (schema.mode === "direct") {
      const rows = await strapi.db
        .connection("categories")
        .select({ id: "id" }, { parentId: schema.parentColumn })
        .whereIn(schema.parentColumn, frontier);

      for (const row of rows as any[]) {
        const childId = Number(row.id);
        if (Number.isInteger(childId) && childId > 0 && !seen.has(childId)) {
          seen.add(childId);
          next.push(childId);
        }
      }
    } else {
      const rows = await strapi.db
        .connection(schema.linkTable)
        .select(
          { childId: schema.childColumn },
          { parentId: schema.parentColumn },
        )
        .whereIn(schema.parentColumn, frontier);

      for (const row of rows as any[]) {
        const childId = Number(row.childId);
        if (Number.isInteger(childId) && childId > 0 && !seen.has(childId)) {
          seen.add(childId);
          next.push(childId);
        }
      }
    }

    frontier = next;
  }

  return Array.from(seen);
};

export default factories.createCoreController(
  "api::product.product",
  ({ strapi }) => ({
    async createSellNow(ctx: any) {
      try {
        const body = ctx.request.body || {};
        const title = String(body.title || "").trim();
        const description = String(body.description || "").trim();
        const priceNumber = Number(body.price);
        const categoryId = Number(body.categoryId);
        const aiAssisted = body.aiAssisted === true || body.aiAssisted === "true";
        const rawDynamicValues = (() => {
          if (body.dynamicValues && typeof body.dynamicValues === "object")
            return body.dynamicValues;
          if (typeof body.dynamicValues === "string") {
            try {
              const parsed = JSON.parse(body.dynamicValues);
              if (parsed && typeof parsed === "object") return parsed;
            } catch (_) {}
          }
          return {};
        })();
        const rawAttributeValues = (() => {
          if (body.attributeValues && typeof body.attributeValues === "object")
            return body.attributeValues;
          if (typeof body.attributeValues === "string") {
            try {
              const parsed = JSON.parse(body.attributeValues);
              if (parsed && typeof parsed === "object") return parsed;
            } catch (_) {}
          }
          if (body.attributes && typeof body.attributes === "object")
            return body.attributes;
          if (typeof body.attributes === "string") {
            try {
              const parsed = JSON.parse(body.attributes);
              if (parsed && typeof parsed === "object") return parsed;
            } catch (_) {}
          }
          return null;
        })();
        const imageIds = (() => {
          const rawImageIds = body.imageIds;
          if (Array.isArray(rawImageIds)) {
            return [
              ...new Set(
                rawImageIds
                  .map((v: any) => Number(v))
                  .filter((v: any) => Number.isInteger(v) && v > 0),
              ),
            ];
          }
          if (typeof rawImageIds === "string") {
            try {
              const parsed = JSON.parse(rawImageIds);
              if (Array.isArray(parsed)) {
                return [
                  ...new Set(
                    parsed
                      .map((v: any) => Number(v))
                      .filter((v: any) => Number.isInteger(v) && v > 0),
                  ),
                ];
              }
            } catch (_) {}
          }
          return [] as number[];
        })();
        const dynamicEntries = [
          ...extractDynamicEntries(rawDynamicValues),
          ...extractDynamicEntries(rawAttributeValues),
        ];
        const dynamicValuesByLowerKey = new Map<string, any>(
          dynamicEntries.map(({ code, rawValue }) => [code, rawValue]),
        );

        if (!title) return ctx.badRequest("title is required.");
        if (!description) return ctx.badRequest("description is required.");
        if (!Number.isFinite(priceNumber) || priceNumber <= 0)
          return ctx.badRequest("price must be > 0.");
        if (!Number.isInteger(categoryId) || categoryId <= 0)
          return ctx.badRequest("categoryId is required.");

        const conditionRawValue =
          dynamicValuesByLowerKey.get("condition") ?? body.condition;
        const condition = conditionRawValue;
        if (!condition) {
          return ctx.badRequest(
            "condition is required and must match product enum values.",
          );
        }

        const rawBrandValue =
          dynamicValuesByLowerKey.get("brand") ??
          dynamicValuesByLowerKey.get("brand_id") ??
          dynamicValuesByLowerKey.get("brandid") ??
          body.brand ??
          body.brandId;
        const rawSizeValue =
          dynamicValuesByLowerKey.get("size") ??
          dynamicValuesByLowerKey.get("size_id") ??
          dynamicValuesByLowerKey.get("sizeid") ??
          dynamicValuesByLowerKey.get("size_men") ??
          dynamicValuesByLowerKey.get("size_women") ??
          dynamicValuesByLowerKey.get("size_kids") ??
          dynamicValuesByLowerKey.get("shoe_size_women") ??
          dynamicValuesByLowerKey.get("shoe_size_men") ??
          dynamicValuesByLowerKey.get("shoe_size_kids") ??
          body.size ??
          body.sizeId;
        const rawColorValue =
          dynamicValuesByLowerKey.get("color") ??
          dynamicValuesByLowerKey.get("colour") ??
          body.color ??
          body.colour;

        const categoryPromise = strapi.entityService.findMany(
          "api::category.category",
          {
            filters: { id: { $eq: categoryId } },
            fields: ["id"],
            limit: 1,
          },
        );

        let brandId: number | null = null;
        const brandPromise = (async () => {
          const lookupValues = toLookupValues(rawBrandValue);
          if (lookupValues.length === 0) return null;
          const idCandidate = lookupValues
            .map((item) => Number(item))
            .find((item) => Number.isInteger(item) && item > 0) as
            | number
            | undefined;
          const textValues = lookupValues
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
          const brandFilters = idCandidate
            ? { id: { $eq: idCandidate } }
            : {
                $or: [
                  {
                    slug: { $in: textValues.map((item) => item.toLowerCase()) },
                  },
                  ...textValues.map((item) => ({ name: { $eqi: item } })),
                ],
              };

          const brandRows = await strapi.entityService.findMany(
            "api::brand.brand",
            {
              filters: brandFilters,
              fields: ["id"],
              limit: 1,
            },
          );
          return brandRows?.[0]?.id ? Number(brandRows[0].id) : null;
        })();

        let sizeId: number | null = null;
        const sizePromise = (async () => {
          const lookupValues = toLookupValues(rawSizeValue);
          if (lookupValues.length === 0) return null;
          const idCandidate = lookupValues
            .map((item) => Number(item))
            .find((item) => Number.isInteger(item) && item > 0) as
            | number
            | undefined;
          const textValues = lookupValues
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
          const sizeFilters = idCandidate
            ? { id: { $eq: idCandidate } }
            : {
                $or: [
                  {
                    slug: { $in: textValues.map((item) => item.toLowerCase()) },
                  },
                  ...textValues.map((item) => ({ name: { $eqi: item } })),
                ],
              };
          const sizeRows = await strapi.entityService.findMany(
            "api::size.size",
            {
              filters: sizeFilters,
              fields: ["id"],
              limit: 1,
            },
          );
          return sizeRows?.[0]?.id ? Number(sizeRows[0].id) : null;
        })();

        let colorId: number | null = null;
        const colorPromise = (async () => {
          if (rawColorValue == null || String(rawColorValue).trim() === "")
            return null;
          const asColorId = Number(rawColorValue);
          const rawColorText = String(rawColorValue).trim();
          const colorFilters =
            Number.isInteger(asColorId) && asColorId > 0
              ? { id: { $eq: asColorId } }
              : {
                  $or: [
                    { slug: { $eq: rawColorText.toLowerCase() } },
                    { name: { $eqi: rawColorText } },
                  ],
                };
          const colorRows = await strapi.entityService.findMany(
            "api::color.color",
            {
              filters: colorFilters,
              fields: ["id"],
              limit: 1,
            },
          );
          return colorRows?.[0]?.id ? Number(colorRows[0].id) : null;
        })();

        let conditionId: number | null = null;
        const conditionPromise = (async () => {
          const rawConditionText = String(conditionRawValue ?? "").trim();
          if (!rawConditionText) return null;

          const asConditionId = Number(rawConditionText);
          const normalizedCondition = normalizeCondition(rawConditionText);
          const normalizedConditionSlug = normalizedCondition
            ? conditionToLabel(normalizedCondition)
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "_")
                .replace(/^_+|_+$/g, "")
            : null;

          const conditionFilters =
            Number.isInteger(asConditionId) && asConditionId > 0
              ? { id: { $eq: asConditionId } }
              : {
                  $or: [
                    { slug: { $eq: rawConditionText.toLowerCase() } },
                    { name: { $eqi: rawConditionText } },
                    ...(normalizedConditionSlug
                      ? [
                          { slug: { $eq: normalizedConditionSlug } },
                          {
                            name: {
                              $eqi: conditionToLabel(normalizedCondition),
                            },
                          },
                        ]
                      : []),
                  ],
                };

          const conditionRows = await strapi.entityService.findMany(
            "api::condition.condition",
            {
              filters: conditionFilters,
              fields: ["id"],
              limit: 1,
            },
          );
          return conditionRows?.[0]?.id ? Number(conditionRows[0].id) : null;
        })();

        const [
          categoryRows,
          resolvedBrandId,
          resolvedSizeId,
          resolvedColorId,
          resolvedConditionId,
        ] = await Promise.all([
          categoryPromise,
          brandPromise,
          sizePromise,
          colorPromise,
          conditionPromise,
        ]);

        if (!categoryRows?.[0]) return ctx.badRequest("Invalid categoryId.");
        brandId = resolvedBrandId;
        sizeId = resolvedSizeId;
        colorId = resolvedColorId;
        conditionId = resolvedConditionId;

        const createdProduct = await strapi.db
          .query("api::product.product")
          .create({
            data: {
              title,
              description: toBlocks(description),
              condition,
              productStatus: "active",
              price: String(priceNumber),
              category: categoryId,
              users_permissions_user: body?.userId ? Number(body.userId) : null,
              aiAssisted: aiAssisted,
              ...(brandId ? { brand: brandId } : {}),
              ...(sizeId ? { size: sizeId } : {}),
              ...(colorId ? { color: colorId } : {}),
              ...(conditionId ? { product_condition: conditionId } : {}),
            },
          });

        if (imageIds.length > 0) {
          await strapi.db.query("api::product.product").update({
            where: { id: createdProduct.id },
            data: { images: imageIds, productStatus: "active" },
          });
        }

        const attributeEntries = dynamicEntries
          .filter(
            ({ code }) =>
              ![].includes(
                String(code ?? "")
                  .trim()
                  .toLowerCase(),
              ),
          )
          .map(({ code, rawValue }) => ({
            code: normalizeCode(code),
            rawValue,
          }))
          .filter(
            ({ code, rawValue }) =>
              Boolean(code) && toLookupValues(rawValue).length > 0,
          );

        if (attributeEntries.length > 0) {
          const uniqueCodes = [
            ...new Set(attributeEntries.map((entry) => entry.code)),
          ];
          const categoryScopedAttributes = await strapi.entityService.findMany(
            "api::category-attribute.category-attribute",
            {
              filters: {
                categories: { id: { $eq: categoryId } },
              },
              fields: ["id", "code", "name", "type"],
              limit: 1000,
            },
          );

          const attributeByCode = new Map<string, any>();
          for (const attr of categoryScopedAttributes as any[]) {
            const key = normalizeCode(attr.code || attr.name);
            if (!key) continue;
            if (!attributeByCode.has(key)) attributeByCode.set(key, attr);
          }

          const missingCodes = uniqueCodes.filter(
            (code) => !attributeByCode.has(code),
          );
          if (missingCodes.length > 0) {
            const fallbackAttributes = await strapi.entityService.findMany(
              "api::category-attribute.category-attribute",
              {
                filters: { code: { $in: missingCodes } },
                fields: ["id", "code", "name", "type"],
                limit: 1000,
              },
            );

            for (const attr of fallbackAttributes as any[]) {
              const key = normalizeCode(attr.code || attr.name);
              if (!key) continue;
              if (!attributeByCode.has(key)) attributeByCode.set(key, attr);
            }
          }

          const stillMissingCodes = uniqueCodes.filter(
            (code) => !attributeByCode.has(code),
          );
          if (stillMissingCodes.length > 0) {
            const broadFallbackAttributes = await strapi.entityService.findMany(
              "api::category-attribute.category-attribute",
              {
                fields: ["id", "code", "name", "type"],
                limit: 5000,
              },
            );
            for (const attr of broadFallbackAttributes as any[]) {
              const keyFromCode = normalizeCode(attr.code);
              const keyFromName = normalizeCode(attr.name);
              if (keyFromCode && !attributeByCode.has(keyFromCode))
                attributeByCode.set(keyFromCode, attr);
              if (keyFromName && !attributeByCode.has(keyFromName))
                attributeByCode.set(keyFromName, attr);
            }
          }

          const enumAttributeIds = [
            ...new Set(
              attributeEntries
                .map(({ code }) => attributeByCode.get(code))
                .filter(
                  (attr) =>
                    attr &&
                    (String(attr.type) === "enum" ||
                      String(attr.type) === "enumeration"),
                )
                .map((attr) => Number(attr.id))
                .filter((id) => Number.isInteger(id) && id > 0),
            ),
          ];

          const optionIdByAttrAndValue = new Map<string, number>();
          const optionIdByAttrAndId = new Map<string, number>();
          if (enumAttributeIds.length > 0) {
            const enumOptions = await strapi.entityService.findMany(
              "api::category-attribute-option.category-attribute-option",
              {
                filters: {
                  category_attribute: { id: { $in: enumAttributeIds } },
                },
                fields: ["id", "value"],
                populate: {
                  category_attribute: {
                    fields: ["id"],
                  },
                },
                limit: 5000,
              },
            );

            for (const option of enumOptions as any[]) {
              const attrId = Number(option?.category_attribute?.id);
              const value = String(option?.value ?? "")
                .trim()
                .toLowerCase();
              const optionId = Number(option?.id);
              if (
                !Number.isInteger(attrId) ||
                !value ||
                !Number.isInteger(optionId)
              )
                continue;
              optionIdByAttrAndValue.set(`${attrId}::${value}`, optionId);
              optionIdByAttrAndId.set(`${attrId}::${optionId}`, optionId);
            }
          }

          const pavCreatePromises = [];
          let createdPavCount = 0;
          for (const { code, rawValue } of attributeEntries) {
            const categoryAttribute = attributeByCode.get(code);
            if (!categoryAttribute) continue;

            const valueType = String(categoryAttribute.type || "string");
            let valueText: string | null = null;
            let valueNumber: string | null = null;
            let valueBoolean: boolean | null = null;
            let optionId: number | null = null;

            if (valueType === "number") {
              const asNumber = Number(getFirstScalarText(rawValue));
              if (!Number.isFinite(asNumber)) continue;
              valueNumber = String(asNumber);
            } else if (valueType === "boolean") {
              const booleanText = getFirstScalarText(rawValue).toLowerCase();
              valueBoolean =
                booleanText === "true" ||
                booleanText === "yes" ||
                rawValue === true ||
                rawValue === 1 ||
                rawValue === "1";
            } else if (valueType === "enum" || valueType === "enumeration") {
              const candidates = toLookupValues(rawValue);
              const selectedAttrId = Number(categoryAttribute.id);
              optionId =
                candidates
                  .map((candidate) => candidate.trim())
                  .map(
                    (candidate) =>
                      optionIdByAttrAndValue.get(
                        `${selectedAttrId}::${candidate.toLowerCase()}`,
                      ) ??
                      optionIdByAttrAndId.get(
                        `${selectedAttrId}::${Number(candidate)}`,
                      ) ??
                      null,
                  )
                  .find(
                    (candidate) => Number.isInteger(candidate) && candidate > 0,
                  ) ?? null;
              valueText = candidates[0] ? String(candidates[0]).trim() : null;
            } else {
              valueText = getFirstScalarText(rawValue);
            }

            if (
              valueText == null &&
              valueNumber == null &&
              valueBoolean == null &&
              !optionId
            ) {
              continue;
            }

            pavCreatePromises.push(
              createPublishedPav(strapi, {
                product: createdProduct.id,
                category_attribute: categoryAttribute.id,
                ...(valueText != null ? { valueText } : {}),
                ...(valueNumber != null ? { valueNumber } : {}),
                ...(valueBoolean != null ? { valueBoolean } : {}),
                ...(optionId ? { category_attribute_option: optionId } : {}),
              }).then((result: any) => {
                if (result) createdPavCount += 1;
                return result;
              }),
            );
          }

          if (pavCreatePromises.length > 0) {
            await Promise.all(pavCreatePromises);
          }

          strapi.log.info(
            `[createSellNow] product=${createdProduct.id} pav_created=${createdPavCount} entries=${attributeEntries.length}`,
          );
        }

        ctx.body = {
          ok: true,
          product: {
            id: createdProduct.id,
            title: createdProduct.title,
          },
        };

        // Fire-and-forget product_created notification
        const sellerId = body?.userId ? Number(body.userId) : null;
        //  const userNotificationSetting = await strapi.config.index.findUserNotificationSettingByUserID(sellerId)
        // const isCreateNotification =   userNotificationSetting?.notificationSettings?.newItems;
        if (
          sellerId
          // && isCreateNotification
        ) {
          createNotification({
            strapi,
            recipientId: sellerId,
            type: "product_created",
            title: "Product listed successfully!",
            body: `"${title}" is now live on Reluv.`,
            link: `/products/${createdProduct.id}`,
          });
        }
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError("Failed to create product.");
      }
    },

    async UpdateProduct(ctx: any) {
      try {
        const body = ctx.request.body.data || {};
        const ProductId = body.productId;
        const title = String(body.title || "").trim();
        const description = String(body.description || "").trim();
        const priceNumber = Number(body.price);
        const categoryId = Number(body.categoryId);

        // ── Parse removedImageIds ─────────────────────────────────────────────
        const removedImageIds = (() => {
          const raw = body.removedImageIds;
          if (Array.isArray(raw)) {
            return [
              ...new Set(
                raw
                  .map((v: any) => Number(v))
                  .filter((v: any) => Number.isInteger(v) && v > 0),
              ),
            ];
          }
          if (typeof raw === "string") {
            try {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed)) {
                return [
                  ...new Set(
                    parsed
                      .map((v: any) => Number(v))
                      .filter((v: any) => Number.isInteger(v) && v > 0),
                  ),
                ];
              }
            } catch (_) {}
          }
          return [] as number[];
        })();

        // ── Parse imageIds (newly added images) ───────────────────────────────
        const imageIds = (() => {
          const rawImageIds = body.imageIds;
          if (Array.isArray(rawImageIds)) {
            return [
              ...new Set(
                rawImageIds
                  .map((v: any) => Number(v))
                  .filter((v: any) => Number.isInteger(v) && v > 0),
              ),
            ];
          }
          if (typeof rawImageIds === "string") {
            try {
              const parsed = JSON.parse(rawImageIds);
              if (Array.isArray(parsed)) {
                return [
                  ...new Set(
                    parsed
                      .map((v: any) => Number(v))
                      .filter((v: any) => Number.isInteger(v) && v > 0),
                  ),
                ];
              }
            } catch (_) {}
          }
          return [] as number[];
        })();

        const rawDynamicValues = (() => {
          if (body.dynamicValues && typeof body.dynamicValues === "object")
            return body.dynamicValues;
          if (typeof body.dynamicValues === "string") {
            try {
              const parsed = JSON.parse(body.dynamicValues);
              if (parsed && typeof parsed === "object") return parsed;
            } catch (_) {}
          }
          return {};
        })();

        const rawAttributeValues = (() => {
          if (body.attributeValues && typeof body.attributeValues === "object")
            return body.attributeValues;
          if (typeof body.attributeValues === "string") {
            try {
              const parsed = JSON.parse(body.attributeValues);
              if (parsed && typeof parsed === "object") return parsed;
            } catch (_) {}
          }
          if (body.attributes && typeof body.attributes === "object")
            return body.attributes;
          if (typeof body.attributes === "string") {
            try {
              const parsed = JSON.parse(body.attributes);
              if (parsed && typeof parsed === "object") return parsed;
            } catch (_) {}
          }
          return null;
        })();

        const dynamicEntries = [
          ...extractDynamicEntries(rawDynamicValues),
          ...extractDynamicEntries(rawAttributeValues),
        ];
        const dynamicValuesByLowerKey = new Map<string, any>(
          dynamicEntries.map(({ code, rawValue }) => [code, rawValue]),
        );

        if (!title) return ctx.badRequest("title is required.");
        if (!description) return ctx.badRequest("description is required.");
        if (!Number.isFinite(priceNumber) || priceNumber <= 0)
          return ctx.badRequest("price must be > 0.");
        if (!Number.isInteger(categoryId) || categoryId <= 0)
          return ctx.badRequest("categoryId is required.");

        const conditionRawValue =
          dynamicValuesByLowerKey.get("condition") ?? body.condition;
        const condition = conditionRawValue;
        if (!condition) {
          return ctx.badRequest(
            "condition is required and must match product enum values.",
          );
        }

        const rawBrandValue =
          dynamicValuesByLowerKey.get("brand") ??
          dynamicValuesByLowerKey.get("brand_id") ??
          dynamicValuesByLowerKey.get("brandid") ??
          body.brand ??
          body.brandId;

        const rawSizeValue =
          dynamicValuesByLowerKey.get("size") ??
          dynamicValuesByLowerKey.get("size_id") ??
          dynamicValuesByLowerKey.get("sizeid") ??
          dynamicValuesByLowerKey.get("size_men") ??
          dynamicValuesByLowerKey.get("size_women") ??
          dynamicValuesByLowerKey.get("size_kids") ??
          dynamicValuesByLowerKey.get("shoe_size_women") ??
          dynamicValuesByLowerKey.get("shoe_size_men") ??
          dynamicValuesByLowerKey.get("shoe_size_kids") ??
          body.size ??
          body.sizeId;

        const rawColorValue =
          dynamicValuesByLowerKey.get("color") ??
          dynamicValuesByLowerKey.get("colour") ??
          body.color ??
          body.colour;

        const categoryPromise = strapi.entityService.findMany(
          "api::category.category",
          {
            filters: { id: { $eq: categoryId } },
            fields: ["id"],
            limit: 1,
          },
        );

        let brandId: number | null = null;
        const brandPromise = (async () => {
          const lookupValues = toLookupValues(rawBrandValue);
          if (lookupValues.length === 0) return null;
          const idCandidate = lookupValues
            .map((item) => Number(item))
            .find((item) => Number.isInteger(item) && item > 0) as
            | number
            | undefined;
          const textValues = lookupValues
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
          const brandFilters = idCandidate
            ? { id: { $eq: idCandidate } }
            : {
                $or: [
                  {
                    slug: { $in: textValues.map((item) => item.toLowerCase()) },
                  },
                  ...textValues.map((item) => ({ name: { $eqi: item } })),
                ],
              };
          const brandRows = await strapi.entityService.findMany(
            "api::brand.brand",
            { filters: brandFilters, fields: ["id"], limit: 1 },
          );
          return brandRows?.[0]?.id ? Number(brandRows[0].id) : null;
        })();

        let sizeId: number | null = null;
        const sizePromise = (async () => {
          const lookupValues = toLookupValues(rawSizeValue);
          if (lookupValues.length === 0) return null;
          const idCandidate = lookupValues
            .map((item) => Number(item))
            .find((item) => Number.isInteger(item) && item > 0) as
            | number
            | undefined;
          const textValues = lookupValues
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
          const sizeFilters = idCandidate
            ? { id: { $eq: idCandidate } }
            : {
                $or: [
                  {
                    slug: { $in: textValues.map((item) => item.toLowerCase()) },
                  },
                  ...textValues.map((item) => ({ name: { $eqi: item } })),
                ],
              };
          const sizeRows = await strapi.entityService.findMany(
            "api::size.size",
            {
              filters: sizeFilters,
              fields: ["id"],
              limit: 1,
            },
          );
          return sizeRows?.[0]?.id ? Number(sizeRows[0].id) : null;
        })();

        let colorId: number | null = null;
        const colorPromise = (async () => {
          if (rawColorValue == null || String(rawColorValue).trim() === "")
            return null;
          const asColorId = Number(rawColorValue);
          const rawColorText = String(rawColorValue).trim();
          const colorFilters =
            Number.isInteger(asColorId) && asColorId > 0
              ? { id: { $eq: asColorId } }
              : {
                  $or: [
                    { slug: { $eq: rawColorText.toLowerCase() } },
                    { name: { $eqi: rawColorText } },
                  ],
                };
          const colorRows = await strapi.entityService.findMany(
            "api::color.color",
            { filters: colorFilters, fields: ["id"], limit: 1 },
          );
          return colorRows?.[0]?.id ? Number(colorRows[0].id) : null;
        })();

        let conditionId: number | null = null;
        const conditionPromise = (async () => {
          const rawConditionText = String(conditionRawValue ?? "").trim();
          if (!rawConditionText) return null;
          const asConditionId = Number(rawConditionText);
          const normalizedCondition = normalizeCondition(rawConditionText);
          const normalizedConditionSlug = normalizedCondition
            ? conditionToLabel(normalizedCondition)
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "_")
                .replace(/^_+|_+$/g, "")
            : null;
          const conditionFilters =
            Number.isInteger(asConditionId) && asConditionId > 0
              ? { id: { $eq: asConditionId } }
              : {
                  $or: [
                    { slug: { $eq: rawConditionText.toLowerCase() } },
                    { name: { $eqi: rawConditionText } },
                    ...(normalizedConditionSlug
                      ? [
                          { slug: { $eq: normalizedConditionSlug } },
                          {
                            name: {
                              $eqi: conditionToLabel(normalizedCondition),
                            },
                          },
                        ]
                      : []),
                  ],
                };
          const conditionRows = await strapi.entityService.findMany(
            "api::condition.condition",
            { filters: conditionFilters, fields: ["id"], limit: 1 },
          );
          return conditionRows?.[0]?.id ? Number(conditionRows[0].id) : null;
        })();

        const [
          categoryRows,
          resolvedBrandId,
          resolvedSizeId,
          resolvedColorId,
          resolvedConditionId,
        ] = await Promise.all([
          categoryPromise,
          brandPromise,
          sizePromise,
          colorPromise,
          conditionPromise,
        ]);

        if (!categoryRows?.[0]) return ctx.badRequest("Invalid categoryId.");
        brandId = resolvedBrandId;
        sizeId = resolvedSizeId;
        colorId = resolvedColorId;
        conditionId = resolvedConditionId;

        // ── Update core product fields ────────────────────────────────────────
        const updatedProduct = await strapi.db
          .query("api::product.product")
          .update({
            where: { id: ProductId },
            data: {
              title,
              description: toBlocks(description),
              condition,
              productStatus: "active",
              price: String(priceNumber),
              category: categoryId,
              users_permissions_user: body?.userId ? Number(body.userId) : null,
              ...(brandId ? { brand: brandId } : {}),
              ...(sizeId ? { size: sizeId } : {}),
              ...(colorId ? { color: colorId } : {}),
              ...(conditionId ? { product_condition: conditionId } : {}),
            },
          });

        // ── Handle image diff: fetch current → remove → add ──────────────────
        const currentProduct = await strapi.entityService.findOne(
          "api::product.product",
          updatedProduct.id,
          { populate: { images: { fields: ["id"] } } },
        );

        const currentImageIds: number[] = (
          ((currentProduct as any)?.images as any[]) ?? []
        ).map((img: any) => Number(img.id));

        // Start from current, remove the ones flagged for removal, add new ones
        const removedSet = new Set(removedImageIds);
        const afterRemoval = currentImageIds.filter(
          (id) => !removedSet.has(id),
        );
        const existingSet = new Set(afterRemoval);
        const toAdd = imageIds.filter((id) => !existingSet.has(id));
        const finalImageIds = [...afterRemoval, ...toAdd];

        if (removedImageIds.length > 0 || toAdd.length > 0) {
          await strapi.db.query("api::product.product").update({
            where: { id: updatedProduct.id },
            data: { images: finalImageIds },
          });
        }

        // ── PAV handling ──────────────────────────────────────────────────────
        const attributeEntries = dynamicEntries
          .filter(
            ({ code }) =>
              ![].includes(
                String(code ?? "")
                  .trim()
                  .toLowerCase(),
              ),
          )
          .map(({ code, rawValue }) => ({
            code: normalizeCode(code),
            rawValue,
          }))
          .filter(
            ({ code, rawValue }) =>
              Boolean(code) && toLookupValues(rawValue).length > 0,
          );

        if (attributeEntries.length > 0) {
          const uniqueCodes = [
            ...new Set(attributeEntries.map((entry) => entry.code)),
          ];

          const categoryScopedAttributes = await strapi.entityService.findMany(
            "api::category-attribute.category-attribute",
            {
              filters: { categories: { id: { $eq: categoryId } } },
              fields: ["id", "code", "name", "type"],
              limit: 1000,
            },
          );

          const attributeByCode = new Map<string, any>();
          for (const attr of categoryScopedAttributes as any[]) {
            const key = normalizeCode(attr.code || attr.name);
            if (!key) continue;
            if (!attributeByCode.has(key)) attributeByCode.set(key, attr);
          }

          const missingCodes = uniqueCodes.filter(
            (code) => !attributeByCode.has(code),
          );
          if (missingCodes.length > 0) {
            const fallbackAttributes = await strapi.entityService.findMany(
              "api::category-attribute.category-attribute",
              {
                filters: { code: { $in: missingCodes } },
                fields: ["id", "code", "name", "type"],
                limit: 1000,
              },
            );
            for (const attr of fallbackAttributes as any[]) {
              const key = normalizeCode(attr.code || attr.name);
              if (!key) continue;
              if (!attributeByCode.has(key)) attributeByCode.set(key, attr);
            }
          }

          const stillMissingCodes = uniqueCodes.filter(
            (code) => !attributeByCode.has(code),
          );
          if (stillMissingCodes.length > 0) {
            const broadFallbackAttributes = await strapi.entityService.findMany(
              "api::category-attribute.category-attribute",
              { fields: ["id", "code", "name", "type"], limit: 5000 },
            );
            for (const attr of broadFallbackAttributes as any[]) {
              const keyFromCode = normalizeCode(attr.code);
              const keyFromName = normalizeCode(attr.name);
              if (keyFromCode && !attributeByCode.has(keyFromCode))
                attributeByCode.set(keyFromCode, attr);
              if (keyFromName && !attributeByCode.has(keyFromName))
                attributeByCode.set(keyFromName, attr);
            }
          }

          const enumAttributeIds = [
            ...new Set(
              attributeEntries
                .map(({ code }) => attributeByCode.get(code))
                .filter(
                  (attr) =>
                    attr &&
                    (String(attr.type) === "enum" ||
                      String(attr.type) === "enumeration"),
                )
                .map((attr) => Number(attr.id))
                .filter((id) => Number.isInteger(id) && id > 0),
            ),
          ];

          const optionIdByAttrAndValue = new Map<string, number>();
          const optionIdByAttrAndId = new Map<string, number>();
          if (enumAttributeIds.length > 0) {
            const enumOptions = await strapi.entityService.findMany(
              "api::category-attribute-option.category-attribute-option",
              {
                filters: {
                  category_attribute: { id: { $in: enumAttributeIds } },
                },
                fields: ["id", "value"],
                populate: { category_attribute: { fields: ["id"] } },
                limit: 5000,
              },
            );
            for (const option of enumOptions as any[]) {
              const attrId = Number(option?.category_attribute?.id);
              const value = String(option?.value ?? "")
                .trim()
                .toLowerCase();
              const optionId = Number(option?.id);
              if (
                !Number.isInteger(attrId) ||
                !value ||
                !Number.isInteger(optionId)
              )
                continue;
              optionIdByAttrAndValue.set(`${attrId}::${value}`, optionId);
              optionIdByAttrAndId.set(`${attrId}::${optionId}`, optionId);
            }
          }

          // ── Delete stale PAVs not in this submission ────────────────────────
          const incomingCodes = new Set(
            attributeEntries.map(({ code }) => code).filter(Boolean),
          );

          const existingPavs = await strapi.entityService.findMany(
            "api::product-attribute-value.product-attribute-value",
            {
              filters: { product: { id: { $eq: updatedProduct.id } } },
              fields: ["id"],
              populate: {
                category_attribute: { fields: ["id", "code", "name"] },
              },
              limit: 5000,
            },
          );

          const deletePromises: Promise<any>[] = [];
          for (const pav of existingPavs as any[]) {
            const pavCode = normalizeCode(
              pav?.category_attribute?.code || pav?.category_attribute?.name,
            );
            if (!pavCode || !incomingCodes.has(pavCode)) {
              deletePromises.push(
                strapi.entityService.delete(
                  "api::product-attribute-value.product-attribute-value",
                  pav.id,
                ),
              );
            }
          }
          if (deletePromises.length > 0) await Promise.all(deletePromises);

          // ── Upsert PAVs for submitted attributes ───────────────────────────
          const pavUpsertPromises: Promise<any>[] = [];
          let upsertedPavCount = 0;

          for (const { code, rawValue } of attributeEntries) {
            const categoryAttribute = attributeByCode.get(code);
            if (!categoryAttribute) continue;

            const valueType = String(categoryAttribute.type || "string");
            let valueText: string | null = null;
            let valueNumber: string | null = null;
            let valueBoolean: boolean | null = null;
            let optionId: number | null = null;

            if (valueType === "number") {
              const asNumber = Number(getFirstScalarText(rawValue));
              if (!Number.isFinite(asNumber)) continue;
              valueNumber = String(asNumber);
            } else if (valueType === "boolean") {
              const booleanText = getFirstScalarText(rawValue).toLowerCase();
              valueBoolean =
                booleanText === "true" ||
                booleanText === "yes" ||
                rawValue === true ||
                rawValue === 1 ||
                rawValue === "1";
            } else if (valueType === "enum" || valueType === "enumeration") {
              const candidates = toLookupValues(rawValue);
              const selectedAttrId = Number(categoryAttribute.id);
              optionId =
                candidates
                  .map((c) => c.trim())
                  .map(
                    (c) =>
                      optionIdByAttrAndValue.get(
                        `${selectedAttrId}::${c.toLowerCase()}`,
                      ) ??
                      optionIdByAttrAndId.get(
                        `${selectedAttrId}::${Number(c)}`,
                      ) ??
                      null,
                  )
                  .find((c) => Number.isInteger(c) && c > 0) ?? null;
              valueText = candidates[0] ? String(candidates[0]).trim() : null;
            } else {
              valueText = getFirstScalarText(rawValue);
            }

            if (
              valueText == null &&
              valueNumber == null &&
              valueBoolean == null &&
              !optionId
            ) {
              continue;
            }

            const pavData = {
              product: updatedProduct.id,
              category_attribute: categoryAttribute.id,
              ...(valueText != null ? { valueText } : {}),
              ...(valueNumber != null ? { valueNumber } : {}),
              ...(valueBoolean != null ? { valueBoolean } : {}),
              ...(optionId ? { category_attribute_option: optionId } : {}),
            };

            pavUpsertPromises.push(
              upsertPublishedPav(
                strapi,
                updatedProduct.id,
                Number(categoryAttribute.id),
                pavData,
              ).then((result: any) => {
                if (result) upsertedPavCount += 1;
                return result;
              }),
            );
          }

          if (pavUpsertPromises.length > 0) {
            await Promise.all(pavUpsertPromises);
          }

          strapi.log.info(
            `[UpdateProduct] product=${updatedProduct.id} pav_upserted=${upsertedPavCount} entries=${attributeEntries.length} pav_deleted=${deletePromises.length} images_removed=${removedImageIds.length} images_added=${toAdd.length}`,
          );
        }

        ctx.body = {
          ok: true,
          product: {
            id: updatedProduct.id,
            title: updatedProduct.title,
          },
        };

        // Fire-and-forget product_updated notification
        const sellerId = body?.userId ? Number(body.userId) : null;
        if (sellerId) {
          createNotification({
            strapi,
            recipientId: sellerId,
            type: "product_created",
            title: "Product updated successfully!",
            body: `"${title}" has been updated on Reluv.`,
            link: `/products/${updatedProduct.id}`,
          });
        }
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError("Failed to update product.");
      }
    },
    async getProducts(ctx: any) {
      const query = ctx.query || ctx.request?.query || {};
      try {
        const filters = {
          productStatus: { $eq: "active" },
          users_permissions_user: {
            $or: [
              { holidayMode: { $eq: false } },
              { holidayMode: { $null: true } },
            ],
          },
        } as any; // Strapi filters aren't perfectly typed
        const products = (await strapi.entityService.findMany(
          "api::product.product",
          {
            filters: filters,

            fields: [
              "id",
              "documentId",
              "title",
              "price",
              "condition",
              "createdAt",
              "isHidden",
              "isVerifiedLuxury",
            ] as any[],
            populate: {
              category: { fields: ["name"] },
              brand: { fields: ["name"] },
              size: { fields: ["name"] },
              color: { fields: ["name"] },
              product_condition: { fields: ["name"] },
              images: { fields: ["id", "url"] },
              users_permissions_user: {
                fields: ["id", "username", "email", "holidayMode"],
              },
              product_attribute_values: {
                fields: ["valueText", "valueNumber", "valueBoolean"],
                populate: {
                  category_attribute: { fields: ["code", "name"] },
                  category_attribute_option: { fields: ["value"] },
                },
              },
            },

            sort: { createdAt: "desc" },
            limit: 20,
            offset: query?.offset ? Number(query?.offset) : 0,
          },
        )) as any[];

        ctx.body = {
          ok: true,
          products: products
            .filter((product: any) => {
              if (product?.isHidden === true) {
                return (
                  Number(product?.users_permissions_user?.id) ===
                  Number(query.userId)
                );
              }
              return true;
            })
            .map((product: any) => {
              const dynamicByCode = new Map<string, string>();
              const pavs = Array.isArray(product?.product_attribute_values)
                ? product.product_attribute_values
                : [];

              for (const pav of pavs) {
                const code = normalizeCode(
                  pav?.category_attribute?.code ||
                    pav?.category_attribute?.name,
                );
                if (!code) continue;
                const textValue = String(
                  pav?.category_attribute_option?.value ??
                    pav?.valueText ??
                    pav?.valueNumber ??
                    pav?.valueBoolean ??
                    "",
                ).trim();
                if (!textValue) continue;
                if (!dynamicByCode.has(code))
                  dynamicByCode.set(code, textValue);
              }

              return {
                id: product.id,
                documentId: product.documentId,
                title: product.title,
                price: product.price,
                isHidden: product.isHidden,
                condition:
                  dynamicByCode.get("condition") ??
                  product?.product_condition?.name ??
                  product?.condition,
                category: product?.category?.name ?? null,
                brand:
                  dynamicByCode.get("brand") ?? product?.brand?.name ?? null,
                size: dynamicByCode.get("size") ?? product?.size?.name ?? null,
                color:
                  dynamicByCode.get("colour") ??
                  dynamicByCode.get("color") ??
                  product?.color?.name ??
                  null,
                images: Array.isArray(product.images)
                  ? product.images.map((img: any) => ({
                      id: img.id,
                      url: img.url,
                    }))
                  : [],
                isVerifiedLuxury: Boolean(product?.isVerifiedLuxury),
                userId: product?.users_permissions_user ?? null,
                holidayMode:
                  product?.users_permissions_user?.holidayMode ?? false,
              };
            }),
        };
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError("Failed to fetch products.");
      }
    },
    async getProductById(ctx: any) {
      try {
        const id = Number(ctx.params?.id);
        if (!Number.isInteger(id) || id <= 0) {
          return ctx.badRequest("A valid product id is required.");
        }

        const productData = (await strapi.entityService.findMany(
          "api::product.product",
          {
            filters: {
              id: { $eq: id },
              $or: [
                { users_permissions_user: { holidayMode: { $ne: true } } },
                { users_permissions_user: { holidayMode: { $null: true } } }
              ],
            },
            fields: [
              "id",
              "title",
              "isHidden",
              "price",
              "condition",
              "likeCount",
              "createdAt",
              "description",
              "isVerifiedLuxury",
            ],
            populate: {
              category: { fields: ["name"] },
              brand: { fields: ["name"] },
              size: { fields: ["name"] },
              color: { fields: ["name"] },
              product_condition: { fields: ["name"] },
              product_attribute_values: {
                fields: ["id", "valueText", "valueNumber", "valueBoolean"],
                populate: {
                  category_attribute: { fields: ["id", "code", "name"] },
                  category_attribute_option: { fields: ["id", "value"] },
                },
              },
              images: { fields: ["id", "url"] },
              users_permissions_user: {
                fields: ["id", "username", "rating_avg", "city", "country"],
                populate: {
                  avatar: { fields: ["id", "url"] },
                  received_reviews: { fields: ["id"] },
                },
              } as any,
            },
            limit: 1,
          },
        )) as any[];

        const product = productData?.[0] as any;
        if (!product) {
          return ctx.notFound("Product not found.");
        }

        const attributes = Array.isArray(product?.product_attribute_values)
          ? product.product_attribute_values.map((pav: any) => ({
              id: pav?.id,
              code: pav?.category_attribute?.code ?? null,
              name: pav?.category_attribute?.name ?? null,
              value:
                pav?.category_attribute_option?.value ??
                pav?.valueText ??
                pav?.valueNumber ??
                pav?.valueBoolean ??
                null,
            }))
          : [];

        const normalizeAttributeCode = (value: unknown) =>
          String(value ?? "")
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_+|_+$/g, "");

        const attributeValue = (...families: string[]) => {
          const normalizedFamilies = families.map(normalizeAttributeCode);
          const match = attributes.find((attribute: any) => {
            const code = normalizeAttributeCode(
              attribute?.code ?? attribute?.name,
            );
            return normalizedFamilies.some(
              (family) =>
                code === family ||
                code.startsWith(`${family}_`) ||
                code.endsWith(`_${family}`),
            );
          });
          return match?.value ?? null;
        };

        ctx.body = {
          ok: true,
          product: {
            id: product.id,
            documentId: product.documentId,
            title: product.title,
            isHidden: product.isHidden,
            description: blocksToText(product.description),
            price: product.price,
            condition:
              product?.product_condition?.name ??
              attributeValue("condition") ??
              product?.condition ??
              null,
            likeCount: Number(product.likeCount ?? 0) || 0,
            createdAt: product.createdAt,
            category: product?.category?.name ?? null,
            categoryId: product?.category?.id ?? null,
            brand:
              product?.brand?.name ??
              attributeValue("brand", "brand_name") ??
              null,
            size:
              product?.size?.name ??
              attributeValue("size", "shoe_size", "clothing_size") ??
              null,
            color:
              product?.color?.name ??
              attributeValue("colour", "color") ??
              null,
            images: Array.isArray(product?.images)
              ? product.images.map((img: any) => ({ id: img.id, url: img.url }))
              : [],
            isVerifiedLuxury: Boolean(product?.isVerifiedLuxury),
            attributes,
            user: product?.users_permissions_user
              ? {
                  ...product.users_permissions_user,
                  avatar: product.users_permissions_user.avatar ?? null,
                  reviews: Array.isArray(product.users_permissions_user.received_reviews)
                    ? product.users_permissions_user.received_reviews.length
                    : 0,
                }
              : null,
          },
        };
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError("Failed to fetch product details.");
      }
    },
    async filterProducts(ctx: any) {
      const startTime = Date.now();
      const user = ctx.state.user;
      const currentUserId = user?.id;
      try {
        const query = ctx.query || {};

        // ── Pagination ──────────────────────────────────────────────────────────
        const pageSize = Math.min(
          100,
          parsePositiveInt(query.pageSize ?? query.limit, 20),
        );
        const offset = Math.max(
          0,
          Number(query.offset || (Number(query.page || 1) - 1) * pageSize || 0),
        );

        // ── Raw inputs ───────────────────────────────────────────────────────────
        const categoryInput = String(
          query.item || query.subCategory || query.category || "",
        ).trim();
        const brandInput = String(query.brand || "").trim();
        const sizeInput = String(query.size || "").trim();
        const conditionInput = String(query.condition || "").trim();
        const colourInput = String(query.colour || query.color || "").trim();
        const materialInput = String(query.material || "").trim();
        const minPrice = parseNumberOrNull(query.minPrice);
        const maxPrice = parseNumberOrNull(query.maxPrice);
        const sortBy = normalizeSort(query.sortBy || query.sort);

        // ── Base filter ──────────────────────────────────────────────────────────
        const filters: any = {
          productStatus: { $eq: "active" },
          $or: [
            { isHidden: { $eq: false } }, // Show if not hidden
            { isHidden: { $eq: null } }, // Show if hidden is null/unset
            // {
            //   $and: [
            //     { isHidden: { $eq: true } },
            //     { users_permissions_user: { id: { $eq: currentUserId } } }, // Show if hidden BUT owned by current user
            //   ],
            // },
          ],
          users_permissions_user: {
            id: { $ne: null },
            holidayMode: { $eq: false },
          },
        };
        const andFilters: any[] = [];

        // ── Category (with cached tree lookup) ───────────────────────────────────
        if (categoryInput) {
          // getCategoryIdsWithDescendants should be memoized/cached externally
          const categoryIds = await getCategoryIdsWithDescendants(
            strapi,
            categoryInput,
          );

          if (categoryIds.length > 0) {
            andFilters.push({ category: { id: { $in: categoryIds } } });
          } else {
            andFilters.push({
              category: {
                $or: [
                  { slug: { $eqi: categoryInput } },
                  { name: { $eqi: categoryInput } },
                  { name: { $containsi: categoryInput } },
                ],
              },
            });
          }
        }

        // ── Brand ────────────────────────────────────────────────────────────────
        if (brandInput) {
          andFilters.push({
            $or: [
              { brand: { name: { $eqi: brandInput } } },
              {
                product_attribute_values: {
                  $and: [
                    {
                      category_attribute: {
                        $or: [
                          { code: { $eqi: "brand" } },
                          { code: { $startsWith: "brand_" } },
                        ],
                      },
                    },
                    {
                      $or: [
                        { valueText: { $eqi: brandInput } },
                        {
                          category_attribute_option: {
                            value: { $eqi: brandInput },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          });
        }

        // ── Size ─────────────────────────────────────────────────────────────────
        if (sizeInput) {
          andFilters.push({
            $or: [
              { size: { name: { $eqi: sizeInput } } },
              {
                product_attribute_values: {
                  $and: [
                    {
                      category_attribute: {
                        $or: [
                          { code: { $eqi: "size" } },
                          { code: { $containsi: "size" } },
                        ],
                      },
                    },
                    {
                      $or: [
                        { valueText: { $eqi: sizeInput } },
                        {
                          category_attribute_option: {
                            value: { $eqi: sizeInput },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          });
        }

        // ── Condition ────────────────────────────────────────────────────────────
        if (conditionInput) {
          const normalizedCondition = normalizeCondition(conditionInput);
          andFilters.push({
            $or: [
              normalizedCondition
                ? { condition: { $eq: normalizedCondition } }
                : { condition: { $eqi: conditionInput } },
              { product_condition: { name: { $eqi: conditionInput } } },
              {
                product_attribute_values: {
                  $and: [
                    {
                      category_attribute: {
                        code: {
                          $in: ["condition", "conditions", "product_condition"],
                        },
                      },
                    },
                    {
                      $or: [
                        { valueText: { $eqi: conditionInput } },
                        {
                          category_attribute_option: {
                            value: { $eqi: conditionInput },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          });
        }

        // ── Price range ───────────────────────────────────────────────────────────
        if (minPrice != null || maxPrice != null) {
          const priceRange: any = {};
          if (minPrice != null) priceRange.$gte = minPrice;
          if (maxPrice != null) priceRange.$lte = maxPrice;
          andFilters.push({ price: priceRange });
        }

        // ── Colour ───────────────────────────────────────────────────────────────
        if (colourInput) {
          andFilters.push({
            $or: [
              { color: { name: { $eqi: colourInput } } },
              {
                product_attribute_values: {
                  $and: [
                    {
                      category_attribute: {
                        code: { $in: ["colour", "color"] },
                      },
                    },
                    {
                      $or: [
                        { valueText: { $eqi: colourInput } },
                        {
                          category_attribute_option: {
                            value: { $eqi: colourInput },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          });
        }

        // ── Material ─────────────────────────────────────────────────────────────
        if (materialInput) {
          andFilters.push({
            $or: [
              {
                product_attribute_values: {
                  $and: [
                    { category_attribute: { code: { $eqi: "material" } } },
                    {
                      $or: [
                        { valueText: { $eqi: materialInput } },
                        {
                          category_attribute_option: {
                            value: { $eqi: materialInput },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          });
        }

        if (andFilters.length > 0) {
          filters.$and = andFilters;
        }

        // ── Sort ─────────────────────────────────────────────────────────────────
        const sort =
          sortBy === "price_asc"
            ? { price: "asc" as const }
            : sortBy === "price_desc"
              ? { price: "desc" as const }
              : { createdAt: "desc" as const };

        // ── DB Query ─────────────────────────────────────────────────────────────
        // We intentionally do NOT deep-populate product_attribute_values here
        // for filtering — filtering happens above via Strapi filter syntax.
        // We only populate what we need to map the response.
        const [products, total] = await Promise.all([
          strapi.entityService.findMany("api::product.product", {
            filters,
            fields: [
              "id",
              "title",
              "price",
              "condition",
              "createdAt",
              "likeCount",
              "isVerifiedLuxury",
            ],
            populate: {
              category: { fields: ["name", "slug"] },
              brand: { fields: ["name", "slug"] },
              size: { fields: ["name"] },
              color: { fields: ["name", "slug"] },
              product_condition: { fields: ["name", "slug"] },
              images: { fields: ["id", "url"] },
              // Minimal PAV population — only what mapping needs
              product_attribute_values: {
                fields: ["valueText", "valueNumber", "valueBoolean"],
                populate: {
                  category_attribute: { fields: ["code", "name"] },
                  category_attribute_option: { fields: ["value"] },
                },
              },
            },
            sort,
            start: offset,
            limit: pageSize + 1, // +1 to detect hasMore
          }) as Promise<any[]>,

          // Run count in parallel for proper pagination metadata
          strapi.entityService.count("api::product.product", { filters }),
        ]);

        const hasMore = products.length > pageSize;
        const pageSlice = hasMore ? products.slice(0, pageSize) : products;

        // ── Map response ─────────────────────────────────────────────────────────
        const mapped = pageSlice.map((product: any) => {
          // Build a code → value map from attribute values (first-write wins)
          const byCode = new Map<string, string>();
          const pavs: any[] = Array.isArray(product.product_attribute_values)
            ? product.product_attribute_values
            : [];

          for (const pav of pavs) {
            const rawCode =
              pav?.category_attribute?.code || pav?.category_attribute?.name;
            const code = normalizeCode(rawCode);
            if (!code) continue;

            const value = String(
              pav?.category_attribute_option?.value ??
                pav?.valueText ??
                pav?.valueNumber ??
                pav?.valueBoolean ??
                "",
            ).trim();

            if (value && !byCode.has(code)) byCode.set(code, value);
          }

          // Helper: try multiple attribute codes, fall back to direct relation field
          const fromAttr = (...codes: string[]) =>
            codes.reduce<string | null>(
              (acc, c) => acc ?? byCode.get(c) ?? null,
              null,
            );

          return {
            id: product.id,
            documentId: product.documentId,
            title: product.title,
            price: product.price,
            likeCount: Number(product.likeCount ?? 0) || 0,
            createdAt: product.createdAt,

            condition:
              fromAttr("condition", "conditions", "product_condition") ??
              product?.product_condition?.name ??
              product?.condition ??
              null,

            category: product?.category?.name ?? null,
            subCategory: null,
            item: null,

            brand: fromAttr("brand", "brands") ?? product?.brand?.name ?? null,

            size: fromAttr("size", "sizes") ?? product?.size?.name ?? null,

            color: fromAttr("colour", "color") ?? product?.color?.name ?? null,

            material: fromAttr("material") ?? null,
            isVerifiedLuxury: Boolean(product?.isVerifiedLuxury),

            images: Array.isArray(product.images)
              ? product.images.map((img: any) => ({ id: img.id, url: img.url }))
              : [],
          };
        });

        strapi.log.debug(
          `filterProducts: ${Date.now() - startTime}ms | offset=${offset} size=${pageSize} total=${total}`,
        );

        ctx.body = {
          ok: true,
          products: mapped,
          pagination: {
            offset,
            pageSize,
            total, // ← now included for frontend pagination
            hasMore,
            page: Math.floor(offset / pageSize) + 1,
            totalPages: Math.ceil(total / pageSize),
          },
        };
      } catch (error) {
        strapi.log.error(
          `filterProducts error after ${Date.now() - startTime}ms:`,
          error,
        );
        return ctx.internalServerError("Failed to fetch filtered products.");
      }
    },
    async searchProducts(ctx: any) {
      try {
        const query = ctx.query || {};
        const searchTerm = String(
          query.q || query.query || query.item || "",
        ).trim();
        const pageSize = Math.min(
          20,
          parsePositiveInt(query.pageSize ?? query.limit, 5),
        );

        if (searchTerm.length < 2) {
          ctx.body = {
            ok: true,
            products: [],
            pagination: {
              offset: 0,
              pageSize,
              hasMore: false,
            },
          };
          return;
        }
        const brandAttributeMatches = (await strapi.db
          .query("api::product-attribute-value.product-attribute-value")
          .findMany({
            where: {
              $and: [
                { category_attribute: { code: { $containsi: "brand" } } },
                {
                  $or: [
                    { valueText: { $containsi: searchTerm } },
                    {
                      category_attribute_option: {
                        value: { $containsi: searchTerm },
                      },
                    },
                  ],
                },
              ],
            },
            populate: {
              product: { select: ["id"] },
              category_attribute: { select: ["code"] },
            },
            limit: 200,
          })) as any[];
        const dynamicBrandProductIds = Array.from(
          new Set(
            brandAttributeMatches
              .filter((pav: any) => {
                const code = normalizeCode(pav?.category_attribute?.code);
                return code === "brand" || code.startsWith("brand_");
              })
              .map((pav: any) => Number(pav?.product?.id))
              .filter((id: number) => Number.isInteger(id) && id > 0),
          ),
        );
        const searchFilters: any[] = [
          { title: { $containsi: searchTerm } },
          { brand: { name: { $containsi: searchTerm } } },
          { category: { name: { $containsi: searchTerm } } },
          { size: { name: { $containsi: searchTerm } } },
          { color: { name: { $containsi: searchTerm } } },
          { product_condition: { name: { $containsi: searchTerm } } },
        ];
        if (dynamicBrandProductIds.length > 0) {
          searchFilters.push({ id: { $in: dynamicBrandProductIds } });
        }
        const products = (await strapi.db
          .query("api::product.product")
          .findMany({
            where: {
              $and: [
                { productStatus: { $eq: "active" } },
                { users_permissions_user: { holidayMode: { $ne: true } } },
                {
                  $or: [
                    { isHidden: { $eq: false } },
                    { isHidden: { $null: true } },
                  ],
                },
                {
                  $or: searchFilters,
                },
              ],
            },
            select: [
              "id",
              "documentId",
              "isHidden",
              "title",
              "price",
              "condition",
              "createdAt",
              "likeCount",
              "isVerifiedLuxury",
            ],
            populate: {
              category: { select: ["name", "slug"] },
              brand: { select: ["name", "slug"] },
              size: { select: ["name"] },
              color: { select: ["name", "slug"] },
              product_condition: { select: ["name", "slug"] },
              images: { select: ["id", "url"] },
              product_attribute_values: {
                select: ["valueText", "valueNumber", "valueBoolean"],
                populate: {
                  category_attribute: { select: ["code"] },
                  category_attribute_option: { select: ["value"] },
                },
              },
            },
            orderBy: { createdAt: "desc" as const },
            offset: 0,
            limit: pageSize + 1,
          })) as any[];

        const hasMore = products.length > pageSize;
        const pageSlice = hasMore ? products.slice(0, pageSize) : products;

        const mapped = pageSlice.map((product: any) => {
            const dynamicByCode = new Map<string, string>();
            const pavs = Array.isArray(product?.product_attribute_values)
              ? product.product_attribute_values
              : [];

            for (const pav of pavs) {
              const code = normalizeCode(pav?.category_attribute?.code);
              if (!code) continue;
              const textValue = String(
                pav?.category_attribute_option?.value ??
                  pav?.valueText ??
                  pav?.valueNumber ??
                  pav?.valueBoolean ??
                  "",
              ).trim();
              if (!textValue) continue;
              if (!dynamicByCode.has(code)) dynamicByCode.set(code, textValue);
            }

            return {
              id: product.id,
              documentId: product.documentId,
              title: product.title,
              price: product.price,
              isHidden: product.isHidden,
              condition: product?.product_condition?.name ?? product?.condition,
              category: product?.category?.name ?? null,
              subCategory: null,
              item: product?.title ?? null,
              brand:
                product?.brand?.name ??
                dynamicByCode.get("brand") ??
                dynamicByCode.get("brand_name") ??
                Array.from(dynamicByCode.entries()).find(([code]) =>
                  code.startsWith("brand_"),
                )?.[1] ??
                null,
              size: product?.size?.name ?? null,
              color:
                product?.color?.name ??
                dynamicByCode.get("colour") ??
                dynamicByCode.get("color") ??
                null,
              material: dynamicByCode.get("material") || null,
              likeCount: Number(product?.likeCount ?? 0) || 0,
              images: Array.isArray(product.images)
                ? product.images.map((img: any) => ({
                    id: img.id,
                    url: img.url,
                  }))
                : [],
            };
          });

        ctx.body = {
          ok: true,
          products: mapped,
          pagination: {
            offset: 0,
            pageSize,
            hasMore,
          },
        };
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError("Failed to search products.");
      }
    },
    async searchMembers(ctx: any) {
      try {
        const query = ctx.query || {};
        const searchTerm = String(
          query.q || query.query || query.item || "",
        ).trim();

        const pageSize = Math.min(
          20,
          parsePositiveInt(query.pageSize ?? query.limit, 5),
        );

        if (searchTerm.length < 2) {
          ctx.body = {
            ok: true,
            members: [],
            pagination: {
              offset: 0,
              pageSize,
              hasMore: false,
            },
          };
          return;
        }

        const members = await strapi.entityService.findMany(
          "plugin::users-permissions.user",
          {
            filters: {
              accountType: { $ne: "admin" },
              blocked: { $eq: false },
              $or: [
                { username: { $containsi: searchTerm } },
                { fullName: { $containsi: searchTerm } },
                { country: { $containsi: searchTerm } },
                { city: { $containsi: searchTerm } },
              ],
            },
            populate: ["avatar"], // 👈 only what you need
            sort: { createdAt: "desc" },
            start: 0,
            limit: pageSize + 1,
          },
        );
        console.log(members);

        const hasMore = members.length > pageSize;
        const pageSlice = hasMore ? members.slice(0, pageSize) : members;

        const mapped = pageSlice.map((member: any) => ({
          id: member.id,
          username: member.username,
          fullName: member.fullName,
          country: member.country,
          city: member.city,

          avatar: member.avatar
            ? {
                id: member.avatar.id,
                url: member.avatar.url,
              }
            : null,
        }));

        ctx.body = {
          ok: true,
          members: mapped,
          pagination: {
            offset: 0,
            pageSize,
            hasMore,
          },
        };
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError("Failed to search members.");
      }
    },

    async getProductsByUserId(ctx: any) {
      try {
        const userId = Number(ctx.params?.userId);
        const includeAll = ctx.query?.includeAll === "true";
        if (!Number.isInteger(userId) || userId <= 0) {
          return ctx.badRequest("A valid user ID is required.");
        }

        const products = (await strapi.entityService.findMany(
          "api::product.product",
          {
            filters: {
              ...(includeAll
                ? { productStatus: { $in: ["draft", "active", "reserved", "sold", "hidden", "pending_verification"] } }
                : { productStatus: { $eq: "active" } }),
              users_permissions_user: { id: { $eq: userId } },
            },
            fields: [
              "id",
              "title",
              "price",
              "condition",
              "likeCount",
              "createdAt",
              "isVerifiedLuxury",
              "productStatus",
            ],
            populate: {
              category: { fields: ["name", "slug"] },
              brand: { fields: ["name", "slug"] },
              size: { fields: ["name"] },
              color: { fields: ["name", "slug"] },
              product_condition: { fields: ["name", "slug"] },
              images: { fields: ["id", "url"] },
              product_attribute_values: {
                fields: ["valueText", "valueNumber", "valueBoolean"],
                populate: {
                  category_attribute: { fields: ["code"] },
                  category_attribute_option: { fields: ["value"] },
                },
              },
            },
            sort: { createdAt: "desc" },
            limit: 100,
          },
        )) as any[];

        const mapped = products.map((product: any) => {
          const dynamicByCode = new Map<string, string>();
          const pavs = Array.isArray(product?.product_attribute_values)
            ? product.product_attribute_values
            : [];
          for (const pav of pavs) {
            const code = normalizeCode(pav?.category_attribute?.code);
            if (!code) continue;
            const textValue = String(
              pav?.category_attribute_option?.value ??
                pav?.valueText ??
                pav?.valueNumber ??
                pav?.valueBoolean ??
                "",
            ).trim();
            if (!textValue) continue;
            if (!dynamicByCode.has(code)) dynamicByCode.set(code, textValue);
          }

          return {
            id: product.id,
            documentId: product.documentId,
            title: product.title,
            price: product.price,
            condition: product?.product_condition?.name ?? product?.condition,
            category: product?.category?.name ?? null,
            brand: product?.brand?.name ?? null,
            size: product?.size?.name ?? null,
            color:
              product?.color?.name ??
              dynamicByCode.get("colour") ??
              dynamicByCode.get("color") ??
              null,
            material: dynamicByCode.get("material") || null,
            likeCount: Number(product?.likeCount ?? 0) || 0,
            productStatus: product.productStatus,
              isVerifiedLuxury: Boolean(product?.isVerifiedLuxury),
            images: Array.isArray(product.images)
              ? product.images.map((img: any) => ({ id: img.id, url: img.url }))
              : [],
          };
        });

        ctx.body = {
          ok: true,
          products: mapped,
        };
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError("Failed to fetch user products.");
      }
    },
    async getFilterOptions(ctx: any) {
      try {
        const query = ctx.query || {};
        const categoryInput = String(
          query.item || query.subCategory || query.category || "",
        ).trim();
        let categoryIdsForOptions: number[] = [];
        let categoryAttributeFilters: any = {};

        if (categoryInput) {
          const categoryIds = await getCategoryIdsWithDescendants(
            strapi,
            categoryInput,
          );
          if (categoryIds.length > 0) {
            categoryIdsForOptions = categoryIds;
            categoryAttributeFilters = {
              categories: { id: { $in: categoryIdsForOptions } },
            };
          } else {
            categoryAttributeFilters = {
              categories: {
                $or: [
                  { slug: { $eqi: categoryInput } },
                  { name: { $eqi: categoryInput } },
                  { name: { $containsi: categoryInput } },
                ],
              },
            };
          }
        }

        const uniqueSorted = (values: string[]): string[] => {
          const seen = new Map<string, string>();
          for (const rawValue of values) {
            const value = String(rawValue || "")
              .trim()
              .replace(/\s+/g, " ");
            if (!value) continue;
            const key = value.toLowerCase();
            if (!seen.has(key)) seen.set(key, value);
          }
          return Array.from(seen.values()).sort((a, b) =>
            a.localeCompare(b, undefined, { sensitivity: "base" }),
          );
        };

        const attributeOptionValuesByCode = new Map<string, string[]>();
        const attributeOptionObjectsByCode = new Map<string, any[]>();

        const categoryAttributes = (await strapi.entityService.findMany(
          "api::category-attribute.category-attribute",
          {
            filters: categoryAttributeFilters,
            fields: ["id", "code", "name", "type"],
            populate: {
              category_attribute_options: {
                fields: ["id", "value", "sortOrder"],
              },
            },
            limit: 5000,
          } as any,
        )) as any[];

        for (const attribute of categoryAttributes) {
          const code = normalizeCode(attribute?.code || attribute?.name);
          if (!code) continue;
          const options = Array.isArray(attribute?.category_attribute_options)
            ? [...attribute.category_attribute_options]
            : [];
          options.sort((a: any, b: any) => {
            const aSort = a?.sortOrder ?? Number.MAX_SAFE_INTEGER;
            const bSort = b?.sortOrder ?? Number.MAX_SAFE_INTEGER;
            if (aSort !== bSort) return Number(aSort) - Number(bSort);
            return String(a?.value ?? "").localeCompare(
              String(b?.value ?? ""),
              undefined,
              { sensitivity: "base" },
            );
          });

          for (const option of options) {
            const value = String(option?.value ?? "").trim();
            const id = Number(option?.id);
            if (!value) continue;

            const values = attributeOptionValuesByCode.get(code) ?? [];
            values.push(value);
            attributeOptionValuesByCode.set(code, values);

            const objects = attributeOptionObjectsByCode.get(code) ?? [];
            objects.push({
              id: Number.isInteger(id) ? id : null,
              title: value,
              value,
            });
            attributeOptionObjectsByCode.set(code, objects);
          }
        }

        const uniqueOptionObjects = (options: any[]): any[] => {
          const seen = new Map<string, any>();
          for (const option of options) {
            const value = String(option?.value ?? "").trim();
            if (!value) continue;
            const key = value.toLowerCase();
            if (!seen.has(key)) seen.set(key, option);
          }
          return Array.from(seen.values());
        };

        const getOptionValues = (...codes: string[]) =>
          uniqueSorted(
            codes.flatMap(
              (code) => attributeOptionValuesByCode.get(code) ?? [],
            ),
          );

        const brands = getOptionValues("brand", "brands");
        const sizes = getOptionValues(
          "size",
          "sizes",
          "size_men",
          "size_women",
          "size_kids",
          "shoe_size_women",
          "shoe_size_men",
          "shoe_size_kids",
        );
        const conditions = uniqueSorted(
          getOptionValues("condition", "conditions", "product_condition").map(
            (value) => conditionToLabel(value),
          ),
        );
        const normalizedColors = getOptionValues("colour", "color", "colors");
        const normalizedMaterials = getOptionValues("material", "materials");

        const categoryAttributeOptions: Record<string, any[]> = {};
        for (const [code, options] of attributeOptionObjectsByCode) {
          categoryAttributeOptions[code] = uniqueOptionObjects(options);
        }

        ctx.body = {
          ok: true,
          options: {
            brand: brands,
            size: sizes,
            condition: conditions,
            colour: normalizedColors,
            color: normalizedColors,
            material: normalizedMaterials,
            sortBy: ["Newest", "Price: Low to high", "Price: High to low"],
            category_attribute_options: categoryAttributeOptions,
          },
        };
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError(
          "Failed to load product filter options.",
        );
      }
    },
   async getDashboardData(ctx: any) {
  try {
    // ── 1. Users & Sellers (count + lightweight owner IDs only) ─────
    const [totalUsers, productOwners, totalOrdersCount, orderMetricRows, recentOrderRows, activeDisputes, recentDisputeRows] =
      await Promise.all([
        strapi.db.query("plugin::users-permissions.user").count(),
        strapi.entityService.findMany("api::product.product", {
          fields: ["id"],
          populate: { users_permissions_user: { fields: ["id"] } },
        }) as Promise<any[]>,
        strapi.db.query("api::order.order").count(),
        strapi.entityService.findMany("api::order.order", {
          fields: ["id", "totalAmount", "paymentStatus"],
          populate: { seller: { fields: ["id", "username", "email"] } },
        }) as Promise<any[]>,
        strapi.entityService.findMany("api::order.order", {
          fields: ["id", "totalAmount", "paymentStatus", "createdAt"],
          populate: { buyer: { fields: ["id", "username", "email"] } },
          sort: { createdAt: "desc" },
          limit: 10,
        }) as Promise<any[]>,
        strapi.db.query("api::dispute.dispute").count(),
        strapi.entityService.findMany("api::dispute.dispute", {
          fields: ["id", "reason", "status", "createdAt"],
          populate: {
            order: { fields: ["id"] },
            raisedBy: { fields: ["id", "username", "email"] },
          },
          sort: { createdAt: "desc" },
          limit: 5,
        }) as Promise<any[]>,
      ]);

    const sellerIds = new Set<number>();
    for (const p of productOwners) {
      const ownerId = Number(p?.users_permissions_user?.id);
      if (ownerId > 0) sellerIds.add(ownerId);
    }
    const totalSellers = sellerIds.size;

    // ── 2. Orders & Pending Payouts (single lightweight pass) ───────
    let totalRevenue = 0;
    let pendingPayout = 0;
    const payoutMap = new Map<string, { name: string; amount: number; orderCount: number }>();

    for (const order of orderMetricRows) {
      const amt = Number(order.totalAmount ?? 0);
      totalRevenue += amt;
      if (order.paymentStatus === "pending") {
        pendingPayout += amt;
        const sellerName: string =
          order?.seller?.username ??
          order?.seller?.email ??
          "Unknown Seller";
        const existing = payoutMap.get(sellerName);
        if (existing) {
          existing.amount += amt;
          existing.orderCount += 1;
        } else {
          payoutMap.set(sellerName, {
            name: sellerName,
            amount: amt,
            orderCount: 1,
          });
        }
      }
    }

    const payouts = Array.from(payoutMap.values())
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5)
      .map((p) => ({
        name: p.name,
        amount: `thb${p.amount.toLocaleString()}`,
        orderCount: p.orderCount,
      }));

    // ── 3. Reported Items (active disputes detail for the card) ─────
    const reportedItems = recentDisputeRows.map((d: any) => ({
      id: d.id,
      reason: d.reason ?? "Unknown",
      status: d.status ?? "OPEN",
      raisedBy:
        d?.raisedBy?.username ??
        d?.raisedBy?.email ??
        "Unknown",
      orderId: d?.order?.id ?? null,
    }));

    // ── 4. Recent Orders ────────────────────────────────────────────
    const recentOrders = recentOrderRows.map((order: any) => ({
      id: `${order.id}`,
      buyer:
        order?.buyer?.username ??
        order?.buyer?.email ??
        "Unknown",
      amount: `thb${(order.totalAmount ?? 0).toLocaleString()}`,
      status: order.paymentStatus ?? "Unknown",
    }));

    // ── 5. Stats ────────────────────────────────────────────────────
    const stats = [
      { label: "Total Users",     value: totalUsers.toLocaleString(),       color: "text-[#cb6f4d]"  },
      { label: "Total Sellers",   value: totalSellers.toLocaleString(),     color: "text-[#007782]"  },
      { label: "Total Orders",    value: totalOrdersCount.toLocaleString(), color: "text-[#cb6f4d]"  },
      { label: "Pending Payouts", value: `${pendingPayout.toLocaleString()}`, color: "text-[#007782]" },
      { label: "Total Disputes", value: activeDisputes.toLocaleString(),    color: "text-red-500"    },
      { label: "Revenue",         value: `${totalRevenue.toLocaleString()}`, color: "text-[#007782]"  },
    ];

    ctx.body = {
      ok: true,
      data: { stats, orders: recentOrders, payouts, reportedItems },
    };
  } catch (error) {
    strapi.log.error(error);
    return ctx.internalServerError("Failed to load dashboard data.");
  }
},

// ── Separate notifications endpoint ────────────────────────────────────────
async getNotifications(ctx: any) {
  try {
    const rawNotifications = await strapi.entityService.findMany(
      "api::notification.notification",
      {
        populate: { recipient: true },
        sort: { createdAt: "desc" },
        limit: 30,
      }
    );

    const notifications = rawNotifications.map((n: any) => {
      const recipientName =
        n?.recipient?.name ??
        n?.recipient?.username ??
        n?.recipient?.email ??
        "Someone";

      return {
        id: n.id,
        type: n.type,
        title: n.title,
        description: strapi.config.index.buildNotificationDescription(n.type, recipientName, n.body),
        read: n.read,
        link: n.link ?? null,
        recipient: recipientName,
        createdAt: n.createdAt,
      };
    });

    ctx.body = { ok: true, data: { notifications } };
  } catch (error) {
    strapi.log.error(error);
    return ctx.internalServerError("Failed to load notifications.");
  }
},
    async getAllUsers(ctx: any) {
      try {
        const query = ctx.query || {};
        const parsedStart = Number(query.start);
        const parsedLimit = Number(query.limit);
        const start = Number.isInteger(parsedStart) && parsedStart >= 0 ? parsedStart : 0;
        const limit =
          Number.isInteger(parsedLimit) && parsedLimit > 0
            ? Math.min(parsedLimit, 100)
            : 100;

        const users = (await strapi.entityService.findMany(
          "plugin::users-permissions.user",
          {
            populate: {
              role: { fields: ["id", "name", "type"] },
              avatar: { fields: ["id", "url", "formats"] },
              products: {
                fields: ["id", "title", "price", "productStatus"],
                populate: { images: { fields: ["id", "url"] } },
              },
              followers: { fields: ["id"] },
              following: { fields: ["id"] },
              received_reviews: { fields: ["id", "rating"] },
            },
            start,
            limit,
          },
        )) as any[];

        const sanitizedUsers = users.map((u: any) => {
          if (!u || typeof u !== "object") return u;
          const {
            password: _pw,
            resetPasswordToken: _rpt,
            confirmationToken: _ct,
            ...safeUser
          } = u;
          return safeUser;
        });

        ctx.body = {
          ok: true,
          data: sanitizedUsers,
        };
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError(
          "Failed to load product filter options.",
        );
      }
    },

    async deleteMyProduct(ctx: any) {
      try {
        const userId = ctx.state?.user?.id;
        if (!userId) return ctx.unauthorized("Authentication required.");

        const id = Number(ctx.params?.id);
        if (!id) return ctx.badRequest("Product id is required.");

        const product = await strapi.db.query("api::product.product").findOne({
          where: { id },
          populate: ["users_permissions_user"],
        });

        if (!product) return ctx.notFound("Product not found.");
        if (product.users_permissions_user?.id !== userId)
          return ctx.forbidden("You can only delete your own products.");

        await strapi.db.query("api::product.product").delete({ where: { id } });

        ctx.body = { ok: true };
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError("Failed to delete product.");
      }
    },
    async updateFavorites(ctx) {
      const { id } = ctx.params;
      const { fav_products, productId } = ctx.request.body;

      // 1. Basic Payload Validation
      if (!productId) {
        return ctx.badRequest("Missing productId in request body");
      }

      if (
        !fav_products ||
        (!fav_products.connect && !fav_products.disconnect)
      ) {
        return ctx.badRequest("Invalid fav_products format");
      }

      try {
        // 2. Fetch the product and its owner's notification preferences
        const product = (await strapi.entityService.findOne(
          "api::product.product",
          productId,
          {
            populate: {
              // title: true,
              users_permissions_user: {
                fields: ["id", "notificationSettings"],
              },
            },
          },
        )) as any;

        if (!product) {
          return ctx.notFound("Target product not found");
        }

        const prodOwner = product?.users_permissions_user?.id;
        const prodTitle = product?.title;
        // const userNotificationSetting = await strapi.config.index.findUserNotificationSettingByUserID(prodOwner)
        // const isCreateNotification =   userNotificationSetting?.notificationSettings?.favourited;
        //   console.log("isCreateNotification",isCreateNotification)

        // 3. Fetch current user with populated favorites
        const user = (await strapi.entityService.findOne(
          "plugin::users-permissions.user",
          Number(id),
          {
            populate: { fav_products: true },
          },
        )) as any;

        if (!user) {
          return ctx.notFound("User not found");
        }

        // 4. Build new relation IDs
        const currentFavs: number[] =
          user.fav_products?.map((p: any) => p.id) || [];
        let newFavIds: number[] = [...currentFavs];
        let isProdAdded = false;

        if (fav_products.connect) {
          isProdAdded = true;
          const connectIds = Array.isArray(fav_products.connect)
            ? fav_products.connect
            : [fav_products.connect];
          newFavIds = [...new Set([...newFavIds, ...connectIds])];
        }

        if (fav_products.disconnect) {
          const disconnectIds = Array.isArray(fav_products.disconnect)
            ? fav_products.disconnect
            : [fav_products.disconnect];
          newFavIds = newFavIds.filter(
            (favId) => !disconnectIds.includes(favId),
          );
        }

        // 5. Update user relation
        const updatedUser = await strapi.entityService.update(
          "plugin::users-permissions.user",
          Number(id),
          {
            data: {
              fav_products: newFavIds as any,
            } as any,
            populate: { fav_products: true },
          },
        );
        if (
          isProdAdded &&
          // isCreateNotification &&
          prodOwner &&
          Number(prodOwner) !== Number(id)
        ) {
          try {
            const conversation =
              await strapi.config.index.createOrGetConversation(
                Number(prodOwner),
                Number(id),
                Number(product?.id),
              );
            await Promise.all([
              createNotification({
                strapi,
                recipientId: prodOwner,
                type: "add_fav_list",
                title: `Your Product "${prodTitle}" was added to a favorites list by User :${user?.username}`,
                body: `Your Product "${prodTitle}" was added to a favorites list by User :${user?.username}`,
                link: `/Messages?conversationId=${conversation?.id}`,
              }),
              createNotification({
                strapi,
                recipientId: Number(id),
                type: "add_fav_list",
                title: `You added "${prodTitle}" to your favorites`,
                body: `"${prodTitle}" has been saved to your favorites list.`,
                link: `/products/${product?.id}`,
              }),
            ]);
          } catch (notifError) {
            // Log notification failure but don't break the user's favorite saving experience
            strapi.log.error(
              "Failed to send favorite notification:",
              notifError,
            );
          }
        }

        // Return the response object via Strapi context
        return (ctx.body = updatedUser);
      } catch (error) {
        strapi.log.error("Error updating user favorites:", error);
        return ctx.internalServerError("Failed to update user favorites");
      }
    },
    async deleteProduct(ctx) {
      // 1. Parse the ID from the frontend request body
      const { id } = ctx.request.body;

      if (!id) {
        return ctx.badRequest("Product ID is required.");
      }

      try {
        // 2. Execute the Strapi DB query using the passed ID
        const entry = await strapi.db.query("api::product.product").delete({
          where: { id: id },
        });

        // 3. Handle case where ID didn't match any existing records
        if (!entry) {
          return ctx.notFound("Product not found.");
        }

        // 4. Return success response
        return ctx.send({
          message: "Product deleted successfully",
          data: entry,
        });
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError(
          "An error occurred while deleting the product.",
        );
      }
    },
    async toggleHide(ctx) {
      // 1. Extract the ID and data from the frontend request
      const { id, data } = ctx.request.body;

      if (!id) {
        return ctx.badRequest("Product ID is required.");
      }

      try {
        // 2. Execute the Strapi DB update query
        // (Make sure 'api::product.product' matches your actual schema UID)
        const entry = await strapi.db.query("api::product.product").update({
          where: { id: id },
          data: {
            // Destructure or explicitly map fields to prevent unintended field injection
            isHidden: data?.isHidden,
          },
        });

        // 3. Handle case where the product wasn't found
        if (!entry) {
          return ctx.notFound("Product not found.");
        }

        // 4. Return the updated entry
        return ctx.send({ message: "Product visibility updated", data: entry });
      } catch (error) {
        strapi.log.error(error);
        return ctx.internalServerError(
          "An error occurred while updating visibility.",
        );
      }
    },
    async relistProduct(ctx) {
      const { id, userId } = ctx.request.body ?? {};
      if (!id || !userId) return ctx.badRequest("Product ID and user ID are required.");
      const product = await strapi.entityService.findOne("api::product.product", id, {
        fields: ["productStatus"],
        populate: { users_permissions_user: { fields: ["id"] } },
      }) as any;
      if (!product) return ctx.notFound("Product not found.");
      if (Number(product.users_permissions_user?.id) !== Number(userId)) {
        return ctx.forbidden("You can only relist your own items.");
      }
      if (product.productStatus !== "sold") {
        return ctx.badRequest("Only sold items can be relisted.");
      }
      const updated = await strapi.entityService.update("api::product.product", id, {
        data: { productStatus: "active", isHidden: false },
      });
      return ctx.send({ data: updated });
    },
  }),
);
