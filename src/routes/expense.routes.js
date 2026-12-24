import express from 'express'
import { createExpense, deleteExpense, createPayment, getBalances } from '../controllers/expense.controllers.js'

import { verifyJWT } from '../middlewares/auth.middleware.js';

const router = express.Router();

// to add an expense : POST /api/expense/create
router.route('/expense/create').post(verifyJWT, createExpense);

// to delete an expense : DELETE /api/expense/:id
router.route('/expense/:id').delete(verifyJWT, deleteExpense);

// to record a payment between two members : POST /api/payment/create
router.route('/payment/create').post(verifyJWT, createPayment);

// to see who owes whom, and the history : GET /api/group/:id/balances
router.route('/group/:id/balances').get(verifyJWT, getBalances);


export {router}
