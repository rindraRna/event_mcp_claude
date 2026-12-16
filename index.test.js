import { test } from 'node:test';
import assert from 'node:assert/strict';
import { total, fraisDeLivraison } from './index.js';

test('total additionne prix × quantité', () => {
    assert.equal(
        total([{ prix: 12, quantite: 2 }, { prix: 3, quantite: 1 }]), 
        27
    );
});

test('livraison offerte dès 50 €', () => {
    assert.equal(
        fraisDeLivraison(50),
        0
    );
    assert.equal(
        fraisDeLivraison(49),
        5
    );
});