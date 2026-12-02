import { docTotals, lineTotal, round } from '../../src/common/utils/money';
import { fulfillmentOf, validateDocLines } from '../../src/modules/purchase-orders/purchase-orders.domain';
import { assertWithinRemaining, payStatusOf } from '../../src/modules/purchases/purchases.domain';
import { BusinessException } from '../../src/common/errors/business.exception';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as BusinessException).code;
  }
  return null;
};

describe('money', () => {
  it('qator summasi = miqdor × narx − chegirma, valyuta aniqligida yaxlitlanadi', () => {
    expect(lineTotal({ qty: 80, price: 22, discount: 40 }, 2).total.toNumber()).toBe(1720);
    expect(lineTotal({ qty: 0.333, price: 3, discount: 0 }, 2).total.toNumber()).toBe(1);
    expect(lineTotal({ qty: 1.5, price: 28001, discount: 0 }, 0).total.toNumber()).toBe(42002); // 42001.5 -> 42002 (UZS, 0 kasr)
  });

  it('hujjat jami = subtotal − umumiy chegirma (PO-002)', () => {
    const t = docTotals([{ qty: 120, price: 18 }, { qty: 80, price: 22, discount: 40 }], 60, 2);
    expect(t.subtotal.toNumber()).toBe(3880);
    expect(t.total.toNumber()).toBe(3820);
  });

  it('float xatosiz: 0.1 + 0.2', () => {
    expect(round(docTotals([{ qty: 1, price: 0.1 }, { qty: 1, price: 0.2 }], 0, 2).total, 2).toString()).toBe('0.3');
  });
});

describe('validateDocLines', () => {
  it('qator chegirmasi qator summasidan oshmaydi', () => {
    expect(code(() => validateDocLines([{ qty: 1, price: 10, discount: 11 }], 0, 2))).toBe('DISCOUNT_EXCEEDS_LINE');
  });
  it('umumiy chegirma subtotal’dan oshmaydi', () => {
    expect(code(() => validateDocLines([{ qty: 1, price: 10 }], 10.01, 2))).toBe('DISCOUNT_EXCEEDS_SUBTOTAL');
    expect(validateDocLines([{ qty: 1, price: 10 }], 10, 2).total.toNumber()).toBe(0);
  });
});

describe('fulfillmentOf', () => {
  it('xarid yo‘q → NOT_PURCHASED, qisman → PARTIALLY, hammasi yopilgan → FULLY', () => {
    expect(fulfillmentOf([{ qty: 1000, purchased: 0 }])).toBe('NOT_PURCHASED');
    expect(fulfillmentOf([{ qty: 1000, purchased: 800 }])).toBe('PARTIALLY_PURCHASED');
    expect(fulfillmentOf([{ qty: 1000, purchased: 1000 }])).toBe('FULLY_PURCHASED');
    expect(fulfillmentOf([{ qty: 10, purchased: 10 }, { qty: 5, purchased: 0 }])).toBe('PARTIALLY_PURCHASED');
  });
});

describe('payStatusOf', () => {
  it('to‘lov holati', () => {
    expect(payStatusOf(100, 0)).toBe('UNPAID');
    expect(payStatusOf(100, 40)).toBe('PARTIALLY_PAID');
    expect(payStatusOf(100, 100)).toBe('PAID');
  });
});

describe('assertWithinRemaining', () => {
  const stats = [{ id: 'l1', name: 'Elektr drel', unit: 'pcs', remaining: 200 }];
  it('qolgan miqdorgacha ruxsat', () => {
    expect(code(() => assertWithinRemaining([{ orderLineId: 'l1', qty: 200 }], stats))).toBeNull();
  });
  it('201 dona → QTY_EXCEEDS_REMAINING', () => {
    expect(code(() => assertWithinRemaining([{ orderLineId: 'l1', qty: 201 }], stats))).toBe('QTY_EXCEEDS_REMAINING');
  });
});
