import { LEASE_FIELDS } from './lease-fields';

const MANUAL_FINANCIAL_FIELDS = new Set([
  'rentAmount',
  'depositAmount',
  'totalAmount',
  'endDate'
]);

export function leaseFieldsForMode(
  property: string | undefined,
  managed: boolean
): readonly (readonly [string, string])[] {

  const fields = LEASE_FIELDS.filter(([key]) =>
    property === 'virginia' ||
    (key !== 'roomNumber' &&
      !key.startsWith('guarantor'))
  );

  if (property !== 'ziegler' || !managed) {
    return fields;
  }

  return [
    ...fields.filter(([key]) =>
      !MANUAL_FINANCIAL_FIELDS.has(key)
    ),
    ['signingDate', 'Planned signing date'],
    ['approvedPetCount', 'Approved standard pets']
  ];
}

export function leaseRequestFields(
  property: string,
  managed: boolean,
  values: Record<string, string>
): Record<string, string | boolean> {

  const fields = Object.fromEntries(
    leaseFieldsForMode(property, managed).map(
      ([key]) => [
        key,
        String(values[key] ?? '').trim()
      ]
    )
  );

  if (property === 'ziegler' && managed) {
    return {
      ...fields,
      managedFinancials: true
    };
  }

  return fields;
}
