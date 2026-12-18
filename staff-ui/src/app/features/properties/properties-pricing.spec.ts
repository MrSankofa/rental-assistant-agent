import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { Properties } from './properties';
import { CrmStore } from '../../core/crm-store';

import type { Offering } from '../../core/models';

function offering(): Offering {
  return {
    offeringId: 'ziegler-home',
    propertyId: 'ziegler',
    label: 'Dearborn Heights',
    rentCents: 155000,
    moveInStatus: 'future',
    availableFrom: '2026-12-26',
    acceptingInquiries: true,
    acceptingTourRequests: true,
    acceptingApplications: false,
    version: 'fictional-version',
    financialConfigurationPublished: true,
    financialConfiguration: {
      schemaVersion: 1,
      depositCents: 150000,
      monthlyPetRentCents: 10000,
      applicationFeeCents: 4000,
      leaseTermMonths: 12,
      maximumPets: 2,
      maximumPetWeightPounds: 40,
      maximumOccupancy: 4,
      earliestShowing: '2026-12-23'
    }
  };
}

function setup() {
  TestBed.resetTestingModule();

  const row=offering();

  const store={
    offerings: signal([row]),
    loading: signal(false),
    dashboard: signal({
      rentalInventoryEnabled: true
    }),
    mutate: vi.fn().mockResolvedValue(true),
    loadInventory:
      vi.fn().mockResolvedValue(undefined)
  };

  TestBed.configureTestingModule({
    imports: [Properties],
    providers: [{
      provide: CrmStore,
      useValue: store
    }]
  });

  const fixture=TestBed.createComponent(Properties);
  const component=fixture.componentInstance;

  component.select(row);

  return {fixture,component,store,row};
}

describe('Dearborn financial editor acceptance',()=>{

  it('renders the actual editable financial controls',async()=>{

    const {fixture}=setup();

    fixture.detectChanges();

    await fixture.whenStable();

    fixture.detectChanges();

    const text=fixture.nativeElement.textContent;

    expect(text).toContain('Security deposit');
    expect(text).toContain('Application fee');
    expect(text).toContain('Monthly rent per approved pet');
    expect(text).toContain('Earliest showing date');

  });

  it('isolates editing from the loaded published record',()=>{

    const {component,row}=setup();

    component.setFinancialMoney(
      'monthlyPetRentCents',125
    );

    expect(
      component.selected()?.financialConfiguration
        ?.monthlyPetRentCents
    ).toBe(12500);

    expect(
      row.financialConfiguration
        ?.monthlyPetRentCents
    ).toBe(10000);

  });

  it('converts dollar input into integer cents',()=>{

    const {component}=setup();

    component.setFinancialMoney(
      'applicationFeeCents',45.25
    );

    expect(
      component.selected()?.financialConfiguration
        ?.applicationFeeCents
    ).toBe(4525);

  });

  it('requires renewed confirmation after price edits',()=>{

    const {component}=setup();

    component.confirmed.set(true);

    component.setFinancialMoney(
      'depositCents',1400
    );

    expect(component.confirmed()).toBe(false);

  });

  it('does not publish unconfirmed changes',async()=>{

    const {component,store}=setup();

    component.setFinancialMoney(
      'monthlyPetRentCents',125
    );

    await component.save();

    expect(store.mutate).not.toHaveBeenCalled();

  });

  it('blocks invalid security deposits',async()=>{

    const {component,store}=setup();

    component.setFinancialMoney(
      'depositCents',2500
    );

    component.confirmed.set(true);

    expect(component.financialError())
      .toContain('Security deposit');

    await component.save();

    expect(store.mutate).not.toHaveBeenCalled();

  });

  it('blocks empty financial inputs',()=>{

    const {component}=setup();

    component.setFinancialMoney(
      'applicationFeeCents',null
    );

    expect(component.financialError())
      .toContain('Application fee');

  });

  it('publishes financial terms with the expected version',async()=>{

    const {component,store}=setup();

    component.rent.set(1600);

    component.setFinancialMoney(
      'depositCents',1400
    );

    component.setFinancialMoney(
      'monthlyPetRentCents',125
    );

    component.confirmed.set(true);

    await component.save();

    expect(store.mutate).toHaveBeenCalledWith(
      '/api/staff/rental-inventory/ziegler-home',
      expect.objectContaining({
        rentCents:160000,
        confirmed:true,
        expectedVersion:'fictional-version',
        financialConfiguration:
          expect.objectContaining({
            depositCents:140000,
            monthlyPetRentCents:12500
          })
      }),
      expect.any(String)
    );

    expect(store.loadInventory)
      .toHaveBeenCalledTimes(1);

  });

  it('retains edits when publication fails',async()=>{

    const {component,store}=setup();

    store.mutate.mockResolvedValue(false);

    component.setFinancialMoney(
      'monthlyPetRentCents',125
    );

    component.confirmed.set(true);

    await component.save();

    expect(
      component.selected()?.financialConfiguration
        ?.monthlyPetRentCents
    ).toBe(12500);

  });

  it('does not attach Dearborn pricing to Detroit updates',async()=>{

    const {component,store}=setup();

    component.select({
      ...offering(),
      propertyId:'virginia',
      offeringId:'virginia-2a',
      financialConfiguration:undefined,
      financialConfigurationPublished:undefined
    });

    component.confirmed.set(true);

    await component.save();

    const payload=store.mutate.mock.calls[0][1];

    expect(payload)
      .not.toHaveProperty('financialConfiguration');

  });

  it('invalidates confirmation after base rent input changes',async()=>{

    const {fixture,component}=setup();

    fixture.detectChanges();

    await fixture.whenStable();

    component.confirmed.set(true);

    fixture.detectChanges();

    const inputs=Array.from(
      fixture.nativeElement.querySelectorAll(
        'input[type="number"]'
      )
    ) as HTMLInputElement[];

    const rentInput=inputs[0];

    expect(rentInput).toBeDefined();

    rentInput.value='1600';

    rentInput.dispatchEvent(
      new Event('input',{bubbles:true})
    );

    fixture.detectChanges();

    expect(component.rent()).toBe(1600);
    expect(component.confirmed()).toBe(false);

  });

});
